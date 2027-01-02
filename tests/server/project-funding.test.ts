/**
 * How a project was paid for (core/server/utils/project-funding.ts) against the
 * in-memory Directus: who may ask, which funds count, and that no bank words
 * leave. Made-up figures.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: (_: string, f: readonly string[]) => [...f] };
});

const P = { big: uuid(7201), phase: uuid(7202), lobby: uuid(7203), theirs: uuid(7204) };
const fund = (id: string, kind: string, over = {}) => ({ id, organization: ORG, name: id, kind, status: "active", opening_balance: 0, project: null, ...over });
const row = (id: string, account: string, date: string, amount: number, over = {}) => ({ id, organization: ORG, account, date, amount, source: "upload", name: "SECRET PAYER", pending: false, removed_at: null, ...over });
const line = (id: string, r: string, amount: number, over = {}) => ({ id, organization: ORG, row: r, amount, kind: "owner_payment", category: "assessment", fund: "sa", loan: null, confirmed_by: ID.userAdmin ?? "u", ...over });

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, books_start_date: null, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track", funds: true, payments: true } } : o)),
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
    hoa_projects: [{ id: P.big, organization: ORG }, { id: P.phase, organization: ORG, parent_project: P.big }, { id: P.lobby, organization: ORG }, { id: P.theirs, organization: OTHER }],
    finance_funds: [fund("op", "operating"), fund("res", "reserve"), fund("sa", "special_assessment", { project: P.big }), fund("free", "special_assessment"), fund("shut", "special_assessment", { status: "closed" })],
    bank_accounts: [{ id: "a", organization: ORG, fund: "sa", status: "statements" }, { id: "chk", organization: ORG, fund: null, status: "statements" }],
    bank_statement_imports: [
      { id: "s2", organization: ORG, account: "a", state: "imported", period_end: "2024-03-31", closing_balance: "740.10" },
      { id: "s3", organization: ORG, account: "a", state: "removed", period_end: "2024-04-30", closing_balance: "1" },
    ],
    bank_transactions: [row("r1", "a", "2024-01-05", 1000.1), row("r2", "a", "2024-02-05", 500), row("r3", "chk", "2024-03-01", 300), row("gone", "a", "2024-03-02", 9999, { removed_at: "2024-04-01" }), row("i", "chk", "2024-03-05", -7.5)],
    bank_row_lines: [line("l1", "r1", 1000.1), line("l2", "r2", 500, { confirmed_by: null }), line("l3", "r3", 300, { fund: "op" }), line("l4", "i", -7.5, { kind: "expense", category: "loan_interest", loan: "loan" })],
    hoa_loans: [{ id: "loan", organization: ORG, fund: "sa", status: "active", opening_owed: "250.00", opening_owed_on: "2024-01-01" }],
    hoa_loan_entries: [], payment_allocations: [], payment_expenses: [], fund_transfers: [], books_openings: [],
    past_years: [], past_helpers: [], quickbooks_links: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.board, db: db() };
let elevated = true;
let route: (e: any) => Promise<any>;
const ask = (project = P.big) => route(ev({ params: { id: project }, query: { orgId: ORG } }));

beforeAll(async () => {
  stubGlobals(state);
  stubMoney();
  vi.stubGlobal("readItemsBatch", (await import("#core/server/utils/directus-graphql")).readItemsBatch);
  vi.stubGlobal("getProjectAccess", async () => ({ elevated }));
  route = (await import("#core/server/api/org/projects/[id]/funding.get")).default as any;
});
beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  elevated = true;
});

describe("how a project was paid for", () => {
  it("adds what owners paid, the loan and what is left, and says what has no label", async () => {
    const got = await ask();
    expect(got.funds).toEqual([{ id: "sa", name: "sa", closed: false, own: true }]);
    expect(got.funding).toEqual({
      owners: 100010, loan: { borrowed: 25000, repaid: 0, owed: 25000 }, borrowingCost: 750,
      unlabelled: { count: 1, cents: 50000 }, elsewhere: 30000, left: 74010, leftOn: "2024-03-31",
    });
    expect(JSON.stringify(got)).not.toContain("SECRET");
  });
  it("counts a fund linked to one of its phases", async () => {
    state.db.finance_funds!.find((f) => f.id === "sa").project = P.phase;
    const got = await ask();
    expect(got.funds).toMatchObject([{ id: "sa", own: false }]);
    expect(got.funding.owners).toBe(100010);
  });
  it("offers an admin the open funds nobody linked, never Operating or a reserve", async () => {
    expect(await ask(P.lobby)).toEqual({ canLink: true, funds: [], choices: [{ id: "free", name: "free" }], funding: null });
  });
  it("lets the board read it and not link", async () => {
    state.who = PERSONAS.board;
    expect(await ask()).toMatchObject({ canLink: false, choices: [], funding: { owners: 100010 } });
  });
  it("refuses an owner, someone not on the project, and another community's project", async () => {
    await expect(ask(P.theirs)).rejects.toMatchObject({ statusCode: 404 });
    state.who = PERSONAS.owner;
    await expect(ask()).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.admin;
    elevated = false;
    await expect(ask()).rejects.toMatchObject({ statusCode: 403 });
  });
});
