/**
 * Past Years: suggestions computed on read (docs/spec-bank-learner.md §5).
 *
 * The books start on 2026-01-01. "chk" and "sav" are kept from statements; the
 * dues rate is $380 a month, $400 for 5A.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const up = (id: string, account: string, amount: number, date: string, extra: Record<string, unknown> = {}) => ({
  id, organization: ORG, account, source: "upload", external_id: `upload:imp:${id}`, date, amount, name: `MADE UP PAYEE ${id}`,
  merchant: null, pending: false, removed_at: null, match_kind: "none", unit: null, vendor: null, ...extra,
});

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" }, books_start_date: "2026-01-01", fiscal_year_start_month: 1 } : o),
    hoa_members: base.hoa_members!.map((m) => (m.id === (PERSONAS.admin.memberId as string) ? { ...m, role: ROLE.admin } : m)),
    hoa_units: [
      { id: "u4b", organization: ORG, unit_number: "4B" },
      { id: "u5a", organization: ORG, unit_number: "5A" },
    ],
    finance_funds: [],
    bank_accounts: [
      { id: "chk", organization: ORG, connection: null, external_id: "manual:c", name: "Checking", mask: "1111", status: "statements", fund: null },
      { id: "sav", organization: ORG, connection: null, external_id: "manual:s", name: "Savings", mask: "2222", status: "statements", fund: null },
    ],
    bank_transactions: [
      up("dues", "chk", 400, "2025-03-03"),
      up("out", "chk", -900, "2025-04-01", { name: "Transfer to Savings" }),
      up("in", "sav", 900, "2025-04-02", { name: "Transfer from Checking" }),
      up("held", "chk", 400, "2025-05-05"),
      up("plain", "chk", -55, "2025-06-06"),
      up("home", "chk", 70, "2025-07-07", { unit: "u4b" }),
    ],
    bank_row_lines: [
      { id: "l-held", organization: ORG, row: "held", position: 0, amount: 400, kind: "not_ours", note: "x", suggested_from: "helper", suggested_reason: null, confirmed_by: null },
    ],
    past_years: [],
    past_rates: [
      { id: "r1", organization: ORG, from_month: "2025-01", stream: "dues", scope: "all", units: null, method: "equal", amount: 380, unit_amounts: { u5a: 400 }, frequency: "monthly", title: "Dues", fund_lines: null },
    ],
    payment_names: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let yearRows: (e: any) => Promise<any>;
const read = async () => {
  const res = await yearRows({ __query: { orgId: ORG }, __params: { year: "2025" } } as any);
  return new Map<string, any>(res.rows.map((r: any) => [r.id, r]));
};

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  yearRows = (await import("#core/server/api/org/past-books/years/[year]/index.get")).default;
});

beforeEach(() => {
  state.db = db();
  fake.reset();
});

describe("GET past-books/years/:year suggestions", () => {
  it("a dues amount, a paired transfer and a chosen home come back suggested with a reason", async () => {
    const rows = await read();
    expect(rows.get("dues").suggestion).toMatchObject({ kind: "owner_payment", unit: "u5a", category: "dues", suggestedFrom: "dues_amount", suggestedReason: "Equal to this home's dues", amount: 400, confirmed: false });
    expect(rows.get("out").suggestion).toMatchObject({ kind: "transfer", otherRow: "in", suggestedFrom: "pairing", suggestedReason: "The same amount moved between your accounts", amount: -900 });
    expect(rows.get("in").suggestion).toMatchObject({ kind: "transfer", otherRow: "out", suggestedFrom: "pairing" });
    expect(rows.get("home").suggestion).toMatchObject({ kind: "owner_payment", unit: "u4b", suggestedReason: expect.stringContaining("is not this home's dues or an assessment"), misfit: true, category: null });
    expect(rows.get("plain").suggestion).toBeNull();
    expect(rows.get("dues").lines).toEqual([]);
  });

  it("the read writes nothing", async () => {
    const before = structuredClone(state.db);
    await read();
    // The fake lists a table the first time it is read, so an empty new one is not a write.
    expect(Object.fromEntries(Object.entries(state.db).filter(([k, rows]) => k in before || rows!.length))).toEqual(before);
  });

  it("a row with a helper's open suggestion gets no learner suggestion", async () => {
    const held = (await read()).get("held");
    expect(held.suggestion).toBeNull();
    expect(held.lines).toHaveLength(1);
  });

  it("a closed year suggests nothing", async () => {
    state.db.past_years!.push({ id: "y25", organization: ORG, year: 2025, scope_key: `${ORG}:2025`, source: "statements", state: "closed" });
    expect([...(await read()).values()].every((r) => r.suggestion === null)).toBe(true);
  });
});

describe("GET past-books/years/:year suggestions with assessments", () => {
  it("names the assessment over dues, splits a combined payment, and marks a misfit", async () => {
    state.db.past_rates!.push({ id: "a1", organization: ORG, from_month: "2025-03", stream: "assessment", scope: "all", units: null, method: "equal", amount: 8200, unit_amounts: null, frequency: "once", title: "Roof", fund_lines: null });
    state.db.bank_transactions!.push(
      up("roof", "chk", 8200, "2025-02-03", { unit: "u4b" }),
      up("both", "chk", 8580, "2025-03-04", { unit: "u4b" }),
      up("nameless", "chk", 8200, "2025-03-05", { name: "DEPOSIT" }),
    );
    const rows = await read();
    expect(rows.get("roof").suggestion).toMatchObject({ unit: "u4b", category: "assessment", amount: 8200, forMonths: [{ month: "2025-03", amount: 8200 }] });
    expect(rows.get("both").suggestion.parts.map((l: any) => [l.category, l.amount])).toEqual([["assessment", 8200], ["dues", 380]]);
    expect(rows.get("nameless").suggestion).toMatchObject({ kind: "owner_payment", unit: null, category: "assessment" });
  });
});
