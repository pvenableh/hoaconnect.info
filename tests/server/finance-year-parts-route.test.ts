/**
 * GET /api/org/money/finances for a year built from parts
 * (docs/spec-finance-year-parts.md §7, §8 tests 1 to 6 at the route), over the
 * fake Directus: bank statements for January to March, then the books.
 * Sharing is still by whole year (YP.5 makes it by month). Made-up data.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const START = "2027-04-01";
const OTHER = uuid(990);
const SHARED = { shared_at: "2027-04-02T00:00:00Z", unshared_at: null };

function db(): Db {
  const base = seed();
  const bank = (id: string, date: string, amount: string, extra: Record<string, unknown> = {}) => ({
    id, organization: ORG, account: "chk", source: "upload", date, amount, pending: false, removed_at: null, match_kind: "none", ...extra,
  });
  const label = (row: string, amount: string, kind: string, category: string | null, extra: Record<string, unknown> = {}) => ({
    id: `l-${row}-${kind}`, organization: ORG, row, amount, kind, unit: null, fund: null, category, for_months: null, confirmed_by: ID.userAnn, ...extra,
  });
  const statement = (month: string, end: string, opening: string, closing: string, extra: Record<string, unknown> = {}) => ({
    id: `imp-${month}`, organization: ORG, account: "chk", state: "imported", period_start: `${month}-01`, period_end: `${month}-${end}`, opening_balance: opening, closing_balance: closing, ...extra,
  });
  const fund = { organization: ORG, status: "active", opening_balance: "0.00", opening_balance_date: START, date_created: "2027-04-01T00:00:00Z" };
  const paid = { organization: ORG, fund: null, status: "paid", vendor: null, vendor_ref: null, expense_date: null };
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG
        ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" }, books_start_date: START, fiscal_year_start_month: 1, timezone: "America/New_York", owners_see_finances: true, quickbooks_leads: false }
        : o),
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m.id === ID.memberBob ? { ...m, member_type: "owner", status: "active" } : m)),
    hoa_member_units: [{ id: uuid(921), member_id: ID.memberBob, unit_id: uuid(901), start_date: "2026-01-01", end_date: null, member_type: "owner", status: "published" }],
    finance_funds: [
      { id: "f-op", kind: "operating", name: "Operating", owner_visible: true, ...fund },
      { id: "f-res", kind: "reserve", name: "Reserve", owner_visible: true, ...fund },
    ],
    bank_accounts: [{ id: "chk", organization: ORG, name: "Checking", mask: "1234", status: "statements", balance_current: null }],
    bank_transactions: [
      bank("dec", "2026-12-28", "480.00"),
      bank("i1", "2027-01-10", "14000.00"), bank("o1", "2027-01-12", "-9000.00"),
      bank("i2", "2027-02-10", "14000.00"), bank("o2", "2027-02-12", "-8500.00"),
      bank("i3", "2027-03-10", "14500.00"), bank("o3", "2027-03-12", "-10000.00"),
      bank("gone", "2027-01-11", "-1.23", { removed_at: "2027-04-02" }),
      bank("theirs", "2027-01-11", "-7777.00", { organization: OTHER }),
    ],
    bank_row_lines: [
      label("dec", "480.00", "owner_payment", "dues", { unit: uuid(901), for_months: [{ month: "2027-01", cents: 48000 }] }),
      label("i1", "14000.00", "owner_payment", "dues"), label("o1", "-9000.00", "expense", "insurance"),
      label("i2", "14000.00", "owner_payment", "dues"), label("o2", "-8500.00", "expense", "utilities"),
      label("i3", "14000.00", "owner_payment", "dues"), label("i3", "500.00", "paid_ahead", null, { for_months: [{ month: "2027-04", cents: 50000 }] }),
      label("o3", "-10000.00", "expense", "landscaping"),
    ],
    bank_statement_imports: [
      statement("2026-12", "31", "40520.00", "41000.00"),
      statement("2027-01", "31", "41000.00", "46000.00"),
      statement("2027-02", "28", "46000.00", "51500.00"),
      statement("2027-03", "31", "51500.00", "56000.00"),
      statement("2027-03", "31", "1.00", "2.00", { id: "imp-removed", state: "removed" }),
    ],
    past_years: [
      { id: "py-26", organization: ORG, year: 2026, source: "statements", state: "closed", ...SHARED },
      { id: "py-27", organization: ORG, year: 2027, source: "statements", state: "working", ...SHARED },
      { id: "py-25", organization: ORG, year: 2025, source: "reference_ledger", state: "closed", ...SHARED },
      { id: "py-o", organization: OTHER, year: 2024, source: "statements", state: "closed", ...SHARED },
    ],
    month_totals: [],
    payment_transactions: [],
    payment_allocations: [
      { id: "a1", organization: ORG, kind: "payment", amount: "14000.00", date: "2027-04-05", fund: null, payment_request: null, transaction: { id: "t1", method: "check", status: "succeeded", livemode: null } },
      { id: "a2", organization: ORG, kind: "credit", amount: "500.00", date: "2027-04-01", fund: null, payment_request: null, transaction: { id: "t2", method: "credit_memo", status: "succeeded", livemode: null } },
    ],
    payment_requests: [],
    payment_expenses: [{ id: "e1", title: "Mowing", amount: "9250.00", category: "landscaping", paid_date: "2027-04-08", ...paid }],
    fund_transfers: [],
    budgets: [{ id: "b1", organization: ORG, fiscal_year: 2027, fund: null, state: "adopted" }],
    budget_lines: [{ id: "bl1", organization: ORG, budget: "b1", kind: "expense", category: "landscaping", amount: "12000.00", months: null }],
    payment_names: [],
    books_openings: [{ id: "bo", organization: ORG, state: "open", statement_lines: [{ bankAccountId: "chk", label: "Checking", endingCents: 5600000, unclearedCents: 75000, inTransitCents: 0 }], statement_total: "55250.00", fund_lines: [] }],
    opening_adjustments: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let route: (e: any) => Promise<any>;
const get = (query: Record<string, string> = {}, who: Who = PERSONAS.admin) => {
  state.who = who;
  return route({ __query: { orgId: ORG, ...query } });
};
const typeMonth = (month: string, income: number, expense: number, closing: string) =>
  state.db.month_totals!.push({
    id: `mt-${month}`, organization: ORG, month, closing_balance: closing, set_aside_at: null, statement: null,
    lines: [{ kind: "income", category: "dues", fund: null, amount: income }, { kind: "expense", category: "utilities", fund: null, amount: expense }],
  });
const sources = (a: any) => a.months.slice(0, 5).map((m: any) => m.source);

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  for (const [k, v] of Object.entries(await import("#core/server/utils/funds"))) vi.stubGlobal(k, v);
  vi.stubGlobal("isStripeLiveMode", () => false);
  for (const [k, v] of Object.entries(await import("#core/server/utils/addons"))) vi.stubGlobal(k, v);
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, keys: string | string[]) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && [keys].flat().some((k) => featureOn(org.modules, k))) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404 });
  });
  route = (await import("#core/server/api/org/money/finances.get")).default as any;
});
beforeEach(() => {
  state.db = db();
  fake.reset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-04-30T15:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("1. the driving case", () => {
  it.each([["the board", PERSONAS.admin], ["an owner", PERSONAS.owner]])("%s reads January to March from statements, then the books", async (_n, who) => {
    const a = await get({}, who);
    expect(a.viewer).toBe(who === PERSONAS.owner ? "owner" : "board");
    expect(sources(a)).toEqual(["statements", "statements", "statements", "recorded", null]);
    expect(a).toMatchObject({ moneyIn: 56_500, moneyOut: 36_750, net: 19_750, beforeStart: false });
    expect(a.gaps).toEqual([expect.objectContaining({ from: "2027-03", to: "2027-04", endedWith: 56_000, beganWith: 55_250, difference: 750, explained: true })]);
    expect(a.years).toEqual([2027, 2026]);
    const json = JSON.stringify(a);
    for (const hidden of ["7777", "py-", "imp-", uuid(901), "\"chk\""]) expect(json).not.toContain(hidden);
  });

  it("the December deposit for January is 2026's", async () => {
    expect((await get({ year: "2026" }, PERSONAS.owner)).moneyIn).toBe(480);
  });

  it("an unshared year is the board's alone, tagged so; an owner reads no records there", async () => {
    state.db.past_years!.find((y) => y.id === "py-27")!.shared_at = null;
    const board = await get();
    expect(board.moneyIn).toBe(56_500);
    expect(board.months.slice(0, 4).map((m: any) => m.ownersSee)).toEqual([false, false, false, true]);
    const owner = await get({}, PERSONAS.owner);
    expect(sources(owner)).toEqual(["none", "none", "none", "recorded", null]);
    expect(owner).toMatchObject({ moneyIn: 14_000, moneyOut: 9_250, gaps: [] });
    for (const n of ["56000", "51500", "8500"]) expect(JSON.stringify(owner)).not.toContain(n);
  });

  it("shared through February, an owner has no March and no line about April's opening (§7)", async () => {
    state.db.past_years!.find((y) => y.id === "py-27")!.shared_through = "2027-02";
    const owner = await get({}, PERSONAS.owner);
    expect(sources(owner)).toEqual(["statements", "statements", "none", "recorded", null]);
    expect(owner).toMatchObject({ moneyIn: 42_000, moneyOut: 26_750, gaps: [] });
    expect(await get()).toMatchObject({ moneyIn: 56_500, moneyOut: 36_750, gaps: [{ from: "2027-03" }] });
  });

  it("works for a year that starts in July", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.fiscal_year_start_month = 7;
    const a = await get();
    expect(a.year).toBe(2027);
    expect(a.months.map((m: any) => m.source)).toEqual(["none", "none", "none", "none", "none", "statements", "statements", "statements", "statements", "recorded", null, null]);
    expect(a.moneyIn).toBe(56_980);
  });
});

describe("2 to 4. sources", () => {
  it("a draft start is enough, and shared statements stand over recorded money before it", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.books_start_date = null;
    Object.assign(state.db.books_openings![0]!, { state: "draft", statement_lines: [{ bankAccountId: "chk", endingCents: 5600000, startDate: START }] });
    for (const f of state.db.finance_funds!) f.opening_balance_date = null;
    state.db.payment_expenses!.push({ ...state.db.payment_expenses![0]!, id: "e0", amount: "77.00", paid_date: "2027-02-03" });
    const a = await get();
    expect([a.months[1].source, a.months[1].expense]).toEqual(["statements", 8_500]);
    expect(a.gaps).toEqual([expect.objectContaining({ kind: "unknown", reason: "books_not_open", reasonMonth: "2027-04" })]);
    state.db.past_years!.find((y) => y.id === "py-27")!.shared_at = null;
    for (const who of [PERSONAS.admin, PERSONAS.owner]) {
      const b = await get({}, who);
      expect([b.months[1].source, b.months[1].expense]).toEqual(["recorded", 77]);
    }
  });

  it("a year of all three sources adds up by month, category and vendor", async () => {
    typeMonth("2027-02", 100.5, 60.25, "46040.25");
    const a = await get({ category: "landscaping" });
    expect(sources(a)).toEqual(["statements", "typed", "statements", "recorded", null]);
    expect(a.yearSources[2027]).toEqual(["statements", "typed", "recorded"]);
    const total = (list: any[], key: string) => Math.round(list.reduce((s, x) => s + x[key] * 100, 0)) / 100;
    expect(a.moneyOut).toBe(28_310.25);
    expect(total(a.months, "expense")).toBe(a.moneyOut);
    expect(total(a.byCategory, "total")).toBe(a.moneyOut);
    expect(total(a.byVendor, "total")).toBe(a.moneyOut);
    expect(a.lines.map((l: any) => [l.title, l.amount])).toEqual([["Mowing", 9_250], ["March 2027, total only", 10_000]]);
    // February typed: 46,040.25 at its end against March's 51,500.
    expect(a.gaps.map((g: any) => [g.from, g.difference])).toEqual([["2027-02", 5_459.75], ["2027-03", 750]]);
  });

  it("a typed month set aside is not used", async () => {
    typeMonth("2027-04", 1, 1, "1.00");
    expect((await get()).months[3]).toMatchObject({ source: "typed", overRecorded: true });
    state.db.month_totals![0]!.set_aside_at = "2027-04-20T00:00:00Z";
    expect((await get()).months[3]).toMatchObject({ source: "recorded", income: 14_000 });
  });
});

describe("5 and 6. gaps and months with no records", () => {
  it("a posted statement adjustment closes the gap; a proposed one does not", async () => {
    const adjustment = { id: "adj", organization: ORG, kind: "statement", status: "proposed", amount: "750.00", fund: null, member: null, unit: null };
    state.db.opening_adjustments!.push(adjustment);
    expect((await get()).gaps).toHaveLength(1);
    adjustment.status = "posted";
    expect((await get()).gaps).toEqual([]);
  });

  it("an owner with a hidden fund gets no amount", async () => {
    state.db.finance_funds![1]!.owner_visible = false;
    const a = await get({}, PERSONAS.owner);
    expect(a.gaps).toEqual([expect.objectContaining({ kind: "different", endedWith: null, beganWith: null, difference: null })]);
    for (const n of ["55250", "56000", "750"]) expect(JSON.stringify(a)).not.toMatch(new RegExp(`(?<![0-9])${n}(?![0-9])`));
  });

  it("one fund picked has none; QuickBooks leading makes it unknown", async () => {
    expect((await get({ fund: "f-op" })).gaps).toEqual([]);
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.quickbooks_leads = true;
    expect((await get()).gaps).toEqual([expect.objectContaining({ kind: "unknown", reason: "quickbooks" })]);
  });

  it("the budget and last year skip months with no records", async () => {
    expect((await get()).budget.expense).toBe(4_000);
    state.db.bank_transactions = state.db.bank_transactions!.filter((r) => !["i3", "o3"].includes(r.id));
    state.db.bank_statement_imports = state.db.bank_statement_imports!.filter((s) => s.period_start !== "2027-03-01");
    const a = await get();
    expect(sources(a)).toEqual(["statements", "statements", "none", "recorded", null]);
    expect(a.budget.expense).toBe(3_000);
    expect(a.comparedMonths).toEqual([]);
    expect(a.thisYearAndLast).toEqual([]);
  });

  it("a year wholly before the start with nothing in it says when the books start", async () => {
    expect((await get({ year: "2024" })).beforeStart).toBe(true);
    expect((await get({ year: "2026" })).beforeStart).toBe(false);
  });
});
