/**
 * What a project cost each home (core/server/utils/project-home-costs.ts)
 * against the in-memory Directus: an owner gets their own home only, by the
 * sharing rules, and nobody else's figure ever leaves. Made-up figures.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: (_: string, f: readonly string[]) => [...f] };
});

const P = { big: uuid(7301), phase: uuid(7302), lobby: uuid(7303), theirs: uuid(7304) };
const U = { bob: "u-bob", ann: "u-ann" };
const fund = (id: string, kind: string, over = {}) => ({ id, organization: ORG, name: id, kind, status: "active", opening_balance: 0, project: null, ...over });
const row = (id: string, date: string, amount: number, over = {}) => ({ id, organization: ORG, account: "a", date, amount, source: "upload", name: "SECRET PAYER", pending: false, removed_at: null, ...over });
const line = (id: string, r: string, amount: number, unit: string | null, over = {}) => ({ id, organization: ORG, row: r, amount, unit, kind: "owner_payment", category: "assessment", fund: "sa", confirmed_by: ID.userAdmin, ...over });
const year = (y: number, over = {}) => ({ id: `y${y}`, organization: ORG, year: y, source: "statements", state: "working", shared_at: "2026-01-01", unshared_at: null, shared_through: null, ...over });
const link = (member: string, unit: string, over = {}) => ({ id: `${member}-${unit}`, organization: ORG, member_id: member, unit_id: unit, member_type: "owner", start_date: "2020-01-01", end_date: null, status: "active", ...over });

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, books_start_date: null, fiscal_year_start_month: 1, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track", funds: true, payments: true } } : o)),
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
    hoa_projects: [{ id: P.big, organization: ORG, member_visible: true }, { id: P.phase, organization: ORG, parent_project: P.big }, { id: P.lobby, organization: ORG, member_visible: true }, { id: P.theirs, organization: OTHER, member_visible: true }],
    hoa_units: [{ id: U.bob, organization: ORG, unit_number: "2" }, { id: U.ann, organization: ORG, unit_number: "10" }],
    hoa_member_units: [link(ID.memberBob, U.bob), link(ID.memberAnn, U.ann)],
    finance_funds: [fund("op", "operating"), fund("sa", "special_assessment", { project: P.big })],
    bank_accounts: [{ id: "a", organization: ORG, fund: "sa", status: "statements" }],
    bank_transactions: [row("r1", "2024-01-05", 300), row("r2", "2025-02-05", 100), row("r3", "2024-03-01", 600), row("r4", "2024-03-02", 50)],
    bank_row_lines: [line("l1", "r1", 300, U.bob), line("l2", "r2", 100, U.bob), line("l3", "r3", 600, U.ann), line("l4", "r4", 50, U.bob, { fund: "op", category: "dues" })],
    project_payments: [{ id: "p1", organization: ORG, project: P.big, amount: 500 }, { id: "p2", organization: ORG, project: P.phase, amount: 1500 }, { id: "px", organization: ORG, project: P.lobby, amount: 9999 }],
    project_home_owed: [],
    payment_expenses: [], payment_allocations: [], payment_requests: [], fund_transfers: [], books_openings: [], hoa_loans: [], hoa_loan_entries: [],
    past_years: [year(2024), year(2025)], past_helpers: [], quickbooks_links: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.owner, db: db() };
let elevated = false;
let route: (e: any) => Promise<any>;
let put: (e: any) => Promise<any>;
const ask = (project = P.big) => route(ev({ params: { id: project }, query: { orgId: ORG } }));

beforeAll(async () => {
  stubGlobals(state);
  stubMoney();
  vi.stubGlobal("readItemsBatch", (await import("#core/server/utils/directus-graphql")).readItemsBatch);
  vi.stubGlobal("getProjectAccess", async () => ({ elevated }));
  vi.stubGlobal("requireMembership", async () => ({ memberId: state.who.memberId }));
  route = (await import("#core/server/api/org/projects/[id]/home-costs.get")).default as any;
  put = (await import("#core/server/api/org/projects/[id]/home-owed.put")).default as any;
});
beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.owner;
  elevated = false;
});

describe("an owner", () => {
  it("gets their own home's amount and its share of the whole project, phases included", async () => {
    const got = await ask();
    expect(got).toEqual({ view: "own", homes: [{ unitId: U.bob, label: "Unit 2", cents: 40000, pct: 20 }], funds: ["sa"], mayBeLow: false, blockers: [] });
    expect(JSON.stringify(got)).not.toMatch(/SECRET|u-ann|200000/);
  });
  it("gets nothing while any of their payments is in a month not shared", async () => {
    state.db.past_years = [year(2024), year(2025, { shared_at: null })];
    expect((await ask()).homes).toEqual([]);
  });
  it("is not shown what an earlier owner paid, nor anything with no start date", async () => {
    state.db.hoa_member_units = [link(ID.memberBob, U.bob, { start_date: "2025-01-01" })];
    expect((await ask()).homes[0].cents).toBe(10000);
    state.db.hoa_member_units = [link(ID.memberBob, U.bob, { start_date: null })];
    expect((await ask()).homes).toEqual([]);
  });
  it("is not charged for dues that were paid into the fund's account", async () => {
    state.db.bank_row_lines = state.db.bank_row_lines!.map((l) => (l.id === "l4" ? { ...l, fund: "sa" } : l));
    expect((await ask()).homes[0].cents).toBe(40000);
  });
  it("gets nothing as a tenant", async () => {
    state.db.hoa_member_units = [link(ID.memberBob, U.bob, { member_type: "tenant" })];
    expect((await ask()).homes).toEqual([]);
  });
  it("is told it may be low while money in has no home", async () => {
    state.db.bank_row_lines!.push(line("l5", "r4", 50, null));
    expect((await ask()).mayBeLow).toBe(true);
  });
  it("is refused a hidden project and another community's", async () => {
    state.db.hoa_projects![0]!.member_visible = false;
    await expect(ask()).rejects.toMatchObject({ statusCode: 403 });
    await expect(ask(P.theirs)).rejects.toMatchObject({ statusCode: 404 });
  });
  it("gets nothing on a project no fund paid for", async () => {
    expect((await ask(P.lobby)).homes).toEqual([]);
  });
});

describe("whoever reads the books", () => {
  beforeEach(() => {
    state.who = PERSONAS.admin;
    elevated = true;
  });
  it("gets every home in number order, and why owners do not see theirs", async () => {
    state.db.hoa_projects![0]!.member_visible = false;
    state.db.past_years = [year(2024, { shared_at: null }), year(2025)];
    state.db.hoa_member_units = [link(ID.memberBob, U.bob, { start_date: null }), link(ID.memberAnn, U.ann)];
    const got = await ask();
    expect(got.view).toBe("all");
    expect(got.homes.map((h: any) => [h.label, h.cents, h.pct])).toEqual([["Unit 2", 40000, 20], ["Unit 10", 60000, 30]]);
    expect(got.blockers).toEqual(["This project is hidden from residents.", "2024 is not shared with owners in Past Years.", "1 home has an owner with no start date."]);
  });
  it("counts a payment made in the app for a home, and a refund", async () => {
    const paid = (id: string, amount: number, kind: string) => ({ id, organization: ORG, fund: "sa", member: ID.memberBob, payment_request: { id: "pr", unit: U.bob }, kind, amount, date: "2026-02-01", transaction: "t" });
    state.db.payment_transactions = [{ id: "t", organization: ORG, method: "check", status: "succeeded", livemode: null }];
    state.db.payment_allocations = [paid("a1", 200, "payment"), paid("a2", -50, "refund")];
    expect((await ask()).homes[0].cents).toBe(55000);
  });
  const save = (homes: any[], on = "2024-12-31", project = P.big) => put(ev({ params: { id: project }, body: { orgId: ORG, on, homes } }));
  const standing = async () => (await ask()).standing.homes.map((h: any) => [h.label, h.paid, h.owed, h.total]);
  it("adds what a home owes, less what it paid after that day", async () => {
    await save([{ unitId: U.bob, owed: "250" }]);
    // $100 of Bob's $400 was paid in 2025, so $150 of the $250 is left.
    expect(await standing()).toEqual([["Unit 2", 40000, 15000, 55000], ["Unit 10", 60000, 0, 60000]]);
    await save([{ unitId: U.bob, owed: "90.50" }], "2025-12-31");
    expect(state.db.project_home_owed).toHaveLength(1);
    expect((await standing())[0]).toEqual(["Unit 2", 40000, 9050, 49050]);
    await save([{ unitId: U.bob, owed: null }]);
    expect(state.db.project_home_owed).toEqual([]);
  });
  it("sends an owner none of it", async () => {
    await save([{ unitId: U.bob, owed: "250" }]);
    state.who = PERSONAS.owner;
    elevated = false;
    expect(Object.keys(await ask())).not.toContain("standing");
    await expect(save([{ unitId: U.bob, owed: "1" }])).rejects.toMatchObject({ statusCode: 403 });
  });
  it("refuses a bad amount, no day, another community's home or project, and writes nothing", async () => {
    for (const bad of [save([{ unitId: U.bob, owed: "-5" }]), save([{ unitId: U.bob, owed: "x" }]), save([{ unitId: U.bob, owed: "5" }], ""), save([{ unitId: U.ann, owed: "5" }, { unitId: "u-else", owed: "5" }]), save([{ unitId: U.bob, owed: "5" }], "2024-12-31", P.theirs)])
      await expect(bad).rejects.toMatchObject({ statusCode: expect.any(Number) });
    expect(state.db.project_home_owed).toEqual([]);
  });
});
