/**
 * The bank learner's hooks (docs/spec-bank-learner.md §6, plan 2.3): a person's
 * label teaches the payee's memory; a thrown learner leaves the save intact;
 * the lists read memory back with its strength. All names are made up.
 *
 * The books start on 2026-01-01; "chk" is kept from statements.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const up = (id: string, amount: number, date: string, extra: Record<string, unknown> = {}) => ({
  id, organization: ORG, account: "chk", source: "upload", external_id: `upload:imp:${id}`, date, amount, name: "MADE UP LAWN CO",
  merchant: null, pending: false, removed_at: null, match_kind: "none", unit: null, vendor: null, payee_key: null, learned: null, ...extra,
});

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" }, books_start_date: "2026-01-01", fiscal_year_start_month: 1 } : o),
    hoa_members: base.hoa_members!.map((m) => (m.id === (PERSONAS.admin.memberId as string) ? { ...m, role: ROLE.admin } : m)),
    hoa_units: [{ id: "u4b", organization: ORG, unit_number: "4B" }],
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating" }],
    bank_accounts: [{ id: "chk", organization: ORG, connection: null, external_id: "manual:c", name: "Checking", mask: "1111", status: "statements", fund: null }],
    bank_transactions: [
      up("a", -50, "2025-02-01"),
      up("b", -60, "2025-03-01"),
      up("c", -70, "2025-04-01"),
      up("d", -80, "2025-05-01"),
      up("dep", 400, "2025-06-01", { name: "MADE UP HOME DEPOSIT" }),
    ],
    bank_row_lines: [],
    past_years: [],
    past_rates: [],
    payment_names: [],
    payee_memory: [],
  };
}

const state: { who: Who; db: Db; fail?: any } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};
const ev = (o: { query?: any; body?: any; params?: any }) => ({ __query: o.query, __body: o.body, __params: o.params }) as any;
const label = (id: string, line: Record<string, unknown>) => h.set!(ev({ params: { id }, body: { orgId: ORG, lines: [line] } }));
const expense = (id: string, amount: number, category = "landscaping") => label(id, { amount, kind: "expense", category, fund: "f-op" });
const rowsOf = async () => new Map<string, any>((await h.years!(ev({ query: { orgId: ORG }, params: { year: "2025" } }))).rows.map((r: any) => [r.id, r]));
const row = (id: string) => state.db.bank_transactions!.find((r) => r.id === id)!;

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  h.set = (await import("#core/server/api/org/past-books/rows/[id]/lines.put")).default;
  h.clear = (await import("#core/server/api/org/past-books/rows/[id]/lines.delete")).default;
  h.years = (await import("#core/server/api/org/past-books/years/[year]/index.get")).default;
});

beforeEach(() => {
  state.db = db();
  state.fail = undefined;
  fake.reset();
});

describe("the learner's hooks", () => {
  it("three confirms make the fourth row suggested as strong; the reason says how often", async () => {
    await expense("a", -50);
    await expense("b", -60);
    expect((await rowsOf()).get("d").suggestion).toMatchObject({ kind: "expense", category: "landscaping", strength: "suggest", suggestedFrom: "same_payee" });
    await expense("c", -70);
    const d = (await rowsOf()).get("d");
    expect(d.suggestion).toMatchObject({ kind: "expense", category: "landscaping", strength: "strong", suggestedReason: "Labelled Landscaping and grounds 3 of 3 times" });
    expect(state.db.payee_memory).toEqual([expect.objectContaining({ direction: "out", total: 3 })]);
    expect(row("a").learned).toBe("expense|landscaping||f-op");
  });

  it("a replay changes nothing; a correction drops strong", async () => {
    await expense("a", -50);
    await expense("a", -50);
    expect(state.db.payee_memory![0]!.total).toBe(1);
    await expense("b", -60);
    await expense("c", -70);
    await expense("d", -80, "admin");
    const memory = state.db.payee_memory![0]!;
    expect(memory.total).toBe(4);
    expect(memory.last_corrected_at).toBeTruthy();
    await h.clear!(ev({ params: { id: "d" }, query: { orgId: ORG } }));
    expect(state.db.payee_memory![0]!.total).toBe(3);
    expect(row("d").learned).toBeNull();
  });

  it("clearing a row's lines takes its answer back out", async () => {
    await expense("a", -50);
    await h.clear!(ev({ params: { id: "a" }, query: { orgId: ORG } }));
    expect(state.db.payee_memory![0]).toMatchObject({ total: 0, answers: [] });
    expect(row("a").learned).toBeNull();
  });

  it("a deposit to a home never enters memory", async () => {
    await label("dep", { amount: 400, kind: "owner_payment", unit: "u4b", category: "dues", fund: "f-op" });
    expect(state.db.payee_memory).toEqual([]);
    expect(row("dep").learned).toBeNull();
  });

  it("a thrown learner leaves the save intact", async () => {
    state.fail = { failUpdateBatch: "payee_memory" };
    const res = await expense("a", -50);
    expect(res.row).toMatchObject({ id: "a", state: "labelled" });
    expect(state.db.bank_row_lines).toHaveLength(1);
    state.fail = { failUpdateBatch: "bank_transactions" };
    const again = await expense("b", -60);
    expect(again.row).toMatchObject({ id: "b", state: "labelled" });
    expect(state.db.bank_row_lines).toHaveLength(2);
  });
});
