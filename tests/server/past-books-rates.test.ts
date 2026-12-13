/**
 * Past rates, Split by Fund and the fund figures (docs/spec-past-books.md §6,
 * §7.3, §7.4, §13, PB.6a). The books start on 2027-01-01; one checking account
 * holds Operating's money and a special assessment's; ten homes paid by lump
 * Zelle with no memos (§16).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const KEEPER = { userId: uuid(306), memberId: uuid(316), grants: { bookkeeper: true } } as Who;
const HOMES = Array.from({ length: 10 }, (_, i) => i + 1);
/** Four lumps in 2025, each three months of $380 dues + $120 assessment. */
const ZELLE = HOMES.flatMap((n) => ["01", "04", "07", "10"].map((m, q) => ({ id: `z${n}-${q}`, unit: `u${n}`, date: `2025-${m}-0${(n % 8) + 1}` })));

const txn = (id: string, date: string, amount: number, unit: string | null = null) => ({
  id, organization: ORG, account: "chk", source: "upload", external_id: `upload:${id}`, date, amount, name: `ZELLE ${id}`, merchant: null,
  pending: false, removed_at: null, match_kind: "none", unit, vendor: null,
});

const RATES = [
  { from_month: "2025-01", stream: "dues", title: "Dues", amount: 380, fund_lines: [{ fundId: "f-op", cents: 38000 }] },
  { from_month: "2025-01", stream: "assessment", title: "Roof and siding, 40 years", amount: 120, fund_lines: [{ fundId: "f-sa", cents: 12000 }] },
];
const wire = (r: (typeof RATES)[number]) => ({ fromMonth: r.from_month, stream: r.stream, scope: "all", units: [], method: "equal", amount: r.amount, frequency: "monthly", title: r.title, fundLines: r.fund_lines });

function db(): Db {
  const base = seed();
  const rows = [...ZELLE.map((z) => txn(z.id, z.date, 1500, z.unit)), txn("lawn", "2025-06-01", -900)];
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG
        ? { ...o, name: "Acme", is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track", funds: true }, books_start_date: "2027-01-01", fiscal_year_start_month: 1, allocation_order: "due_date_then_type" }
        : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === (PERSONAS.admin.memberId as string) ? { ...m, role: ROLE.admin } : m)),
      { id: KEEPER.memberId, organization: ORG, user: KEEPER.userId, first_name: "Kay", last_name: "Books", status: "active", role: ROLE.pm, manager_permissions: { bookkeeper: true } },
    ],
    hoa_units: HOMES.map((n) => ({ id: `u${n}`, organization: ORG, unit_number: String(n), dues_rate: null, voting_weight: null })),
    finance_funds: [
      { id: "f-op", organization: ORG, kind: "operating", name: "Operating", status: "active" },
      { id: "f-sa", organization: ORG, kind: "special_assessment", name: "Special assessment", status: "active" },
    ],
    bank_accounts: [{ id: "chk", organization: ORG, connection: null, external_id: "manual:x", name: "Operating checking", mask: "6789", status: "statements", fund: "f-op" }],
    bank_transactions: rows,
    bank_statement_imports: [
      { id: "imp", organization: ORG, account: "chk", state: "imported", period_start: "2025-01-01", period_end: "2025-12-31", opening_balance: 17500, closing_balance: 17500 + total },
    ],
    bank_row_lines: [
      { id: "lw", organization: ORG, row: "lawn", position: 0, amount: -900, kind: "expense", category: "landscaping", fund: "f-op", confirmed_by: PERSONAS.admin.userId },
    ],
    past_years: [{ id: "py", organization: ORG, year: 2025, scope_key: `${ORG}:2025`, source: "statements", state: "working" }],
    past_rates: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};
const ev = (o: { query?: any; body?: any; params?: any }) => ({ __query: o.query, __body: o.body, __params: o.params }) as any;
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, index: e.data?.index }));

const getRates = () => h.getRates!(ev({ query: { orgId: ORG } }));
const putRates = (rates: unknown[]) => h.putRates!(ev({ body: { orgId: ORG, rates } }));
const split = (rowIds: string[]) => h.split!(ev({ body: { orgId: ORG, rowIds } }));
const bulk = (rows: unknown[]) => h.bulk!(ev({ body: { orgId: ORG, rows } }));
const summary = () => h.summary!(ev({ params: { year: "2025" }, query: { orgId: ORG } }));
const putYear = (body: Record<string, unknown>) => h.putYear!(ev({ params: { year: "2025" }, body: { orgId: ORG, ...body } }));

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  h.getRates = (await import("#core/server/api/org/past-books/rates/index.get")).default;
  h.putRates = (await import("#core/server/api/org/past-books/rates/index.put")).default;
  h.suggest = (await import("#core/server/api/org/past-books/rates/suggest.post")).default;
  h.split = (await import("#core/server/api/org/past-books/rows/split-by-fund.post")).default;
  h.bulk = (await import("#core/server/api/org/past-books/lines/bulk.post")).default;
  const at = "#core/server/api/org/past-books/years/[year]";
  h.summary = (await import(/* @vite-ignore */ `${at}/summary.get`)).default;
  h.putYear = (await import(/* @vite-ignore */ `${at}/index.put`)).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
  vi.stubGlobal("setHeader", vi.fn());
});
afterEach(() => vi.useRealTimers());

describe("the rates sheet", () => {
  it("saves dues and an assessment side by side, then changes one and removes the other", async () => {
    const sheet = await putRates(RATES.map(wire));
    expect(sheet.rates.map((r: any) => [r.stream, r.amount, r.fundLines])).toEqual([["dues", 380, [{ fundId: "f-op", cents: 38000 }]], ["assessment", 120, [{ fundId: "f-sa", cents: 12000 }]]]);
    expect(state.db.past_rates).toHaveLength(2);
    const [dues] = sheet.rates;
    const again = await putRates([{ ...dues, amount: 400, fundLines: [{ fundId: "f-op", bps: 10000 }] }]);
    expect(again.rates).toHaveLength(1);
    expect(state.db.past_rates).toEqual([expect.objectContaining({ id: dues.id, amount: 400, fund_lines: [{ fundId: "f-op", bps: 10000 }] })]);
    expect((await getRates()).rates[0]).toMatchObject({ id: dues.id, amount: 400 });
  });

  it("refuses a rate whose fund lines do not add up, naming it, and writes nothing", async () => {
    const bad = [wire(RATES[0]!), { ...wire(RATES[1]!), amount: 130 }];
    expect(await refused(putRates(bad))).toEqual({ status: 422, reason: "fund_lines_do_not_add_up", index: 1 });
    expect(state.db.past_rates).toEqual([]);
  });

  it("refuses a change reaching a closed year, and the bookkeeper", async () => {
    state.db.past_years![0]!.state = "closed";
    expect(await refused(putRates(RATES.map(wire)))).toMatchObject({ status: 409, reason: "year_closed" });
    expect((await putRates([{ ...wire(RATES[0]!), fromMonth: "2026-01" }])).rates).toHaveLength(1);
    state.who = KEEPER;
    expect((await refused(putRates([]))).status).toBe(403);
    expect((await getRates()).canEdit).toBe(false);
  });
});

describe("Split by Fund", () => {
  it("40 Zelle rows for ten homes split in one bulk step; the fund totals equal the grid's", async () => {
    expect(await refused(split(ZELLE.map((z) => z.id)))).toMatchObject({ status: 409, reason: "no_rates" });
    await putRates(RATES.map(wire));
    const proposal = await split([...ZELLE.map((z) => z.id), "lawn"]);
    expect(proposal.rows).toHaveLength(40);
    expect(proposal.skipped).toEqual([{ rowId: "lawn", reason: "money_out", message: "Money out is not split by fund." }]);
    expect(proposal.totals).toEqual({ funds: [{ fund: "f-op", amount: 45600 }, { fund: "f-sa", amount: 14400 }], paidAhead: 0, unexplained: 0 });
    expect(proposal.rows.find((r: any) => r.rowId === "z4-1").lines).toEqual([
      expect.objectContaining({ amount: 1140, kind: "owner_payment", unit: "u4", fund: "f-op", category: "dues", monthsBy: "rule", suggestedFrom: "split_rule", forMonths: [{ month: "2025-04", amount: 380 }, { month: "2025-05", amount: 380 }, { month: "2025-06", amount: 380 }] }),
      expect.objectContaining({ amount: 360, fund: "f-sa", category: "assessment" }),
    ]);
    expect(state.db.bank_row_lines).toHaveLength(1);

    const labelled = await bulk(proposal.rows.map((r: any) => ({ rowId: r.rowId, lines: r.lines })));
    expect(labelled.rows.every((r: any) => r.state === "labelled")).toBe(true);
    expect(state.db.bank_row_lines!.filter((l) => l.suggested_from === "split_rule" && l.confirmed_by)).toHaveLength(80);

    const s = await summary();
    const byFund = Object.fromEntries(s.fundFigures.funds.map((f: any) => [f.fundId, f.collected.cents]));
    expect(byFund).toEqual({ "f-op": 4_560_000, "f-sa": 1_440_000 });
    expect(byFund["f-op"] + byFund["f-sa"]).toBe(s.grid.reduce((t: number, g: any) => t + g.total.cents, 0));
    expect(s.grid.every((g: any) => g.owedCents === 600_000 && g.differenceCents === 0)).toBe(true);
    expect(s.fundFigures.funds.find((f: any) => f.fundId === "f-sa")).toMatchObject({ shouldHoldCents: 1_440_000, heldBy: ["chk"], elsewhereCents: 1_440_000 });
    expect(s.hasRates).toBe(true);
  });

  it("the owed and difference columns show a home that is behind, and an override", async () => {
    await putRates(RATES.map(wire));
    const proposal = await split(ZELLE.filter((z) => z.id !== "z3-3").map((z) => z.id));
    await bulk(proposal.rows.map((r: any) => ({ rowId: r.rowId, lines: r.lines })));
    let home3 = (await summary()).grid.find((g: any) => g.unitId === "u3");
    expect(home3).toMatchObject({ owedCents: 600_000, total: { cents: 450_000 }, differenceCents: 150_000, behind: ["2025-10", "2025-11", "2025-12"] });

    await putYear({ overrides: { u3: { "2025-11": null, "2025-12": null } }, openingOwed: { u3: 25 } });
    home3 = (await summary()).grid.find((g: any) => g.unitId === "u3");
    expect(home3).toMatchObject({ owedCents: 500_000, openingOwedCents: 2_500, differenceCents: 52_500, behind: ["2025-10"] });
    expect(state.db.past_years![0]).toMatchObject({ overrides: { u3: { "2025-11": null, "2025-12": null } }, opening_owed: { u3: 2500 } });
  });

  it("keeps the months a person typed, and skips a row with no home", async () => {
    await putRates(RATES.map(wire));
    state.db.bank_transactions!.push(txn("anon", "2025-02-10", 500));
    state.db.bank_row_lines!.push({ id: "typed", organization: ORG, row: "z1-0", position: 0, amount: 1500, kind: "owner_payment", unit: "u1", for_months: [{ month: "2025-06", cents: 150000 }], months_by: "person", confirmed_by: PERSONAS.admin.userId });
    const p = await split(["z1-0", "anon"]);
    expect(p.skipped.map((s: any) => s.reason)).toEqual(["no_home"]);
    expect(p.rows[0].lines.map((l: any) => [l.monthsBy, l.forMonths.map((m: any) => m.month)])).toEqual([["person", ["2025-06", "2025-07", "2025-08"]], ["person", ["2025-06", "2025-07", "2025-08"]]]);
  });
});

describe("the fund figures", () => {
  it("start from the typed first day, and only the Treasurer types it", async () => {
    await putRates(RATES.map(wire));
    await putYear({ openingFunds: { "f-op": 5000, "f-sa": 12500 } });
    const s = await summary();
    expect(s.openingFundsTyped).toEqual({ "f-op": 500_000, "f-sa": 1_250_000 });
    expect(s.fundFigures.funds.map((f: any) => [f.fundId, f.openingFrom, f.openingCents, f.spent.cents])).toEqual([["f-op", "typed", 500_000, -90_000], ["f-sa", "typed", 1_250_000, 0]]);
    expect(await refused(putYear({ openingFunds: { nope: 1 } }))).toMatchObject({ status: 422, reason: "bad_input" });
    state.who = KEEPER;
    expect((await refused(putYear({ openingFunds: null }))).status).toBe(403);
  });
});

describe("suggest from payments", () => {
  it("proposes the monthly amount the confirmed payments show", async () => {
    await putRates(RATES.map(wire));
    const proposal = await split(ZELLE.map((z) => z.id));
    await bulk(proposal.rows.map((r: any) => ({ rowId: r.rowId, lines: r.lines })));
    const { suggestions } = await h.suggest!(ev({ body: { orgId: ORG } }));
    expect(suggestions).toEqual([{ fromMonth: "2025-01", amount: 500, units: HOMES.map((n) => `u${n}`), of: 10, text: "10 of 10 homes paid $500.00 a month from January 2025" }]);
  });
});
