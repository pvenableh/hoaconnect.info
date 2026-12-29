/**
 * A fiscal year built from parts (docs/spec-finance-year-parts.md §8, tests 1
 * to 6 at the reader): one source per month, statement money dated by the day
 * it was at the bank, and the balances between months.
 */
import { describe, expect, it } from "vitest";
import { buildFinances, monthRuns, yearSourceTag, type FinancesAnswer, type FinancesInput } from "#core/shared/reporting/finances";
import { financesCsv } from "#core/shared/finance/finances-csv";
import { monthSourceOf, monthsCovered, shiftMonth, type MonthFacts } from "#core/shared/finance/month-sources";
import { linePeriodCents } from "#core/shared/finance/budget";
import { monthEnd } from "#core/shared/finance/month-totals";
import { comparedLine, fullYear, gapText, periodWords, sourceLines, stripedLine, totalsLine } from "#core/shared/finance/source-words";
import { pastYearFigures } from "#core/shared/bank/past-year-figures";

const FUNDS = [
  { id: "f-op", name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: null as string | null },
  { id: "f-res", name: "Reserve", kind: "reserve", status: "active", owner_visible: true, opening_balance_date: null as string | null },
];
const line = (cents: number, kind: string, category: string | null = null, extra: Record<string, unknown> = {}) => ({ cents, kind, unitId: null, fundId: null, category, forMonths: null, confirmed: true, ...extra });
const row = (id: string, date: string, cents: number, lines: any[] = []) => ({ id, date, cents, name: "", accountId: "chk", lines });
const sum = (list: ReadonlyArray<{ total: number }>) => Math.round(list.reduce((s, r) => s + r.total * 100, 0)) / 100;

/** §7: three statement months, then the books. `first` is the fiscal year's first month. */
function world(first: string, startMonth: number, over: Partial<FinancesInput> = {}, opts: { through?: number; shared?: boolean } = {}) {
  const m = (i: number) => shiftMonth(first, i);
  const start = `${m(3)}-01`;
  const year = startMonth === 1 ? Number(first.slice(0, 4)) : Number(first.slice(0, 4)) + 1;
  const rows = [
    row("dec", `${m(-1)}-28`, 48_000, [line(48_000, "owner_payment", "dues", { unitId: "u1", forMonths: [{ month: m(0), cents: 48_000 }] })]),
    row("i0", `${m(0)}-10`, 1_400_000, [line(1_400_000, "owner_payment", "dues")]),
    row("o0", `${m(0)}-12`, -900_000, [line(-900_000, "expense", "insurance")]),
    row("i1", `${m(1)}-10`, 1_400_000, [line(1_400_000, "owner_payment", "late_fee")]),
    row("o1", `${m(1)}-12`, -850_000, [line(-850_000, "expense", "utilities")]),
    row("i2", `${m(2)}-10`, 1_450_000, [line(1_400_000, "owner_payment", "dues"), line(50_000, "paid_ahead", null, { forMonths: [{ month: m(3), cents: 50_000 }] })]),
    row("o2", `${m(2)}-12`, -1_000_000, [line(-1_000_000, "expense", "landscaping")]),
  ];
  const opening = [4_052_000, 4_100_000, 4_600_000, 5_150_000, 5_600_000];
  const statements = [-1, 0, 1, 2].map((i) => ({ accountId: "chk", start: `${m(i)}-01`, end: monthEnd(m(i)), openingCents: opening[i + 1]!, closingCents: opening[i + 2]! }));
  const covered = statements.flatMap(monthsCovered);
  const past = (y: number, months: string[]) => ({ year: y, shared: opts.shared ?? true, months, entries: pastYearFigures({ year: y, startMonth, rows, operatingFundId: "f-op", datedBy: "bank" }) });
  const input: FinancesInput = {
    viewer: "board",
    allocations: [
      { kind: "payment", amount: "13900.00", date: `${m(3)}-05`, fund: null, payment_request: "c1", transaction: { method: "card" } },
      { kind: "payment", amount: "100.00", date: `${m(3)}-06`, fund: null, payment_request: "c2", transaction: { method: "card" } },
      // The $500.00 paid ahead, posted into the books: a credit memo.
      { kind: "credit", amount: "500.00", date: start, fund: null, payment_request: null, transaction: { method: "credit_memo" } },
    ] as never,
    requestTypes: new Map([["c1", "monthly_dues"], ["c2", "late_fee"]]),
    expenses: [
      { id: "e1", status: "paid", title: "Mowing", amount: "9000.00", category: "landscaping", fund: null, paid_date: `${m(3)}-08`, expense_date: null, vendor: null, vendor_ref: { id: "v1", company: "Acme" } },
      { id: "e2", status: "paid", title: "Power", amount: "250.00", category: "utilities", fund: null, paid_date: `${m(3)}-09`, expense_date: null, vendor: "typed", vendor_ref: null },
    ] as never,
    funds: FUNDS.map((f) => ({ ...f, opening_balance_date: start })),
    startMonth,
    today: monthEnd(m(3)),
    booksStart: start,
    pastYears: [past(year - 1, covered.filter((x) => x < first)), past(year, covered.filter((x) => x >= first).slice(0, opts.through ?? 3))],
    balances: { statements, rows, books: { open: true, startDate: start, totalCents: 5_525_000, unclearedCents: 75_000, inTransitCents: 0 } },
    ...over,
  };
  return { m, start, year, input, build: (more: Partial<FinancesInput> = {}) => buildFinances({ ...input, ...more }) };
}
const typedMonth = (month: string, income: number, out: number, closingBalance: number) => ({
  month, closingBalance, statement: null,
  lines: [{ kind: "income" as const, category: "dues", fund: null, amount: income }, { kind: "expense" as const, category: "utilities", fund: null, amount: out }],
});

describe.each([["2027-01", 1], ["2026-07", 7]] as const)("1. the driving case, a year from %s", (first, startMonth) => {
  const w = world(first, startMonth);
  const three = w.build();

  it("each month reads from its source, and the year to date adds up", () => {
    expect(three.months.slice(0, 5).map((x) => [x.source, x.income, x.expense])).toEqual([
      ["statements", 14_000, 9_000], ["statements", 14_000, 8_500], ["statements", 14_500, 10_000], ["recorded", 14_000, 9_250], [null, 0, 0],
    ]);
    expect(three).toMatchObject({ moneyIn: 56_500, moneyOut: 36_750, net: 19_750, totalsOnly: false });
    expect(three.period).toMatchObject({ kind: "year_to_date", start: `${first}-01`, end: monthEnd(w.m(3)) });
    expect(three.yearSources[w.year]).toEqual(["statements", "recorded"]);
    expect(yearSourceTag(three, w.year)).toBe("More than one source");
    expect(yearSourceTag(three, w.year - 1)).toBe("From bank statements");
    const csv = financesCsv(three);
    expect(csv).toContain(`Source,${fullYear(w.m(0))}: from bank statements,`);
    expect(csv).toContain(`Source,${fullYear(w.m(3))}: recorded in HOA Connect,`);
    expect(csv).toMatch(/Balance difference,"The balances do not match/);
  });

  it("paid ahead is in once, in the month it arrived; its posted credit adds nothing", () => {
    expect(three.incomeByType.find((i) => i.key === "paid_ahead")?.total).toBe(500);
    expect(w.build({ month: w.m(3) }).moneyIn).toBe(14_000);
  });

  it("has one gap, explained by the uncleared check", () => {
    expect(three.gaps).toEqual([
      { from: w.m(2), to: w.m(3), kind: "different", endedWith: 56_000, beganWith: 55_250, difference: 750, explained: true, reason: null, reasonMonth: null },
    ]);
  });

  it("a deposit that arrived before the year, for its first month, is the year before's", () => {
    const before = w.build({ year: w.year - 1 });
    expect(before.moneyIn).toBe(480);
    expect(before.months.at(-1)).toMatchObject({ month: w.m(-1), income: 480, source: "statements" });
  });

  it("an owner whose months run through the second reads the third as no records, with no gap line", () => {
    const owner = world(first, startMonth, { viewer: "owner" }, { through: 2 }).build();
    expect(owner).toMatchObject({ moneyIn: 42_000, moneyOut: 26_750, gaps: [] });
    expect(owner.months.slice(0, 4).map((x) => x.source)).toEqual(["statements", "statements", "none", "recorded"]);
    // Shared whole, an owner reads what the board reads.
    expect(w.build({ viewer: "owner" })).toMatchObject({ moneyIn: 56_500, moneyOut: 36_750, gaps: three.gaps });
  });

  it("typing a month replaces that month only, and says when it stands in for recorded money", () => {
    const march = w.build({ typedMonths: [typedMonth(w.m(2), 1, 2, 56_000)] });
    expect(march.months.slice(0, 4).map((x) => [x.source, x.income, x.expense, x.overRecorded])).toEqual([
      ["statements", 14_000, 9_000, false], ["statements", 14_000, 8_500, false], ["typed", 1, 2, false], ["recorded", 14_000, 9_250, false],
    ]);
    const april = w.build({ typedMonths: [typedMonth(w.m(3), 3, 4, 100)] });
    expect(april.months[3]).toMatchObject({ source: "typed", income: 3, expense: 4, overRecorded: true });
    expect(april.moneyIn).toBe(42_503);
    expect(april.typedMonths!.map((x) => x.month)).toEqual([w.m(3)]);
  });
});

describe("2. the order of sources", () => {
  const facts = (over: Partial<MonthFacts> = {}): MonthFacts => ({ today: "2027-05-10", start: "2027-04-01", recordsExpenses: true, typed: new Set(), recorded: new Set(), statements: new Map(), ...over });
  const at = (month: string, over: Partial<MonthFacts> = {}) => monthSourceOf(facts(over))(month);

  it("typed, then recorded from the start, then statements before it, then none", () => {
    const typed = new Set(["2027-02", "2027-04"]);
    const statements = new Map([["2027-02", true], ["2027-03", true], ["2027-04", true]]);
    expect(["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"].map((m) => at(m, { typed, statements }))).toEqual(["none", "typed", "statements", "typed", "recorded", null]);
    expect(at("2027-04", { statements })).toBe("recorded");
  });

  it("recorded money before a draft start: under shared statements, over unshared ones", () => {
    const recorded = new Set(["2027-02"]);
    expect(at("2027-02", { recorded, statements: new Map([["2027-02", true]]) })).toBe("statements");
    expect(at("2027-02", { recorded, statements: new Map([["2027-02", false]]) })).toBe("recorded");
    // The owner, given no unshared month, reads the same source.
    expect(at("2027-02", { recorded })).toBe("recorded");
    expect(at("2027-03", { recorded, statements: new Map([["2027-03", false]]) })).toBe("statements");
  });

  it("with no start, every month from the first recorded one; at Records only those with a row", () => {
    const recorded = new Set(["2027-02", "2027-04"]);
    const all = (over: Partial<MonthFacts>) => ["2027-01", "2027-02", "2027-03", "2027-04", "2027-05"].map((m) => at(m, { start: null, recorded, ...over }));
    expect(all({})).toEqual(["none", "recorded", "recorded", "recorded", "recorded"]);
    expect(all({ recordsExpenses: false })).toEqual(["none", "recorded", "none", "recorded", "none"]);
    expect(at("2027-05", { recordsExpenses: false, recorded })).toBe("none");
  });

  it("the reader: a draft start with recorded money before it", () => {
    const w = world("2027-01", 1);
    const early = { id: "e0", status: "paid", title: "Early", amount: "77.00", category: "admin", fund: null, paid_date: "2027-02-03", expense_date: null, vendor: null, vendor_ref: null } as never;
    const draft = { funds: FUNDS, expenses: [early], allocations: [], balances: { ...w.input.balances!, books: { ...w.input.balances!.books!, open: false } } };
    const feb = (a: FinancesAnswer) => [a.months[1]!.source, a.months[1]!.expense];
    expect(feb(w.build(draft))).toEqual(["statements", 8_500]);
    const unshared = world("2027-01", 1, {}, { shared: false });
    expect(feb(unshared.build(draft))).toEqual(["recorded", 77]);
    expect(unshared.build(draft).months.slice(0, 3).map((x) => x.ownersSee)).toEqual([false, true, false]);
    // Once the books open, the fund openings take it out.
    expect(feb(unshared.build({ expenses: [early] }))).toEqual(["statements", 8_500]);
  });
});

describe("3. any mix of sources adds up", () => {
  const w = world("2027-01", 1);
  const mixes: Array<[string, Partial<FinancesInput>]> = [
    ["statements and recorded", {}],
    ["typed first", { typedMonths: [typedMonth("2027-01", 10, 20.01, 1)] }],
    ["typed over both", { typedMonths: [typedMonth("2027-02", 10, 20, 1), typedMonth("2027-04", 5.05, 7.1, 1)] }],
    ["no statements", { pastYears: [] }],
    ["an owner who sees vendors", { viewer: "owner", ownersSeeVendors: true }],
  ];
  it.each(mixes)("%s", (_n, over) => {
    const a = w.build(over);
    expect(sum(a.months.map((x) => ({ total: x.income })))).toBe(a.moneyIn);
    expect(sum(a.months.map((x) => ({ total: x.expense })))).toBe(a.moneyOut);
    expect(sum(a.byCategory)).toBe(a.moneyOut);
    expect(sum(a.incomeByType)).toBe(a.moneyIn);
    if (a.byVendor) expect(sum(a.byVendor)).toBe(a.moneyOut);
  });

  it("the vendors' last row is the months with totals only, and a category lists them after its expenses", () => {
    const a = w.build({ category: "landscaping" });
    expect(a.byVendor!.at(-1)).toMatchObject({ kind: "totals_only", vendorId: null, name: "January to March, totals only", total: 27_500 });
    expect(a.lines!.map((l) => [l.title, l.amount, l.totalOf ?? null])).toEqual([["Mowing", 9_000, null], ["March 2027, total only", 10_000, "2027-03"]]);
    expect(w.build({ vendor: a.byVendor!.at(-1)!.key }).lines).toEqual([]);
    expect(monthRuns(["2027-01", "2027-03", "2027-04", "2027-06"])).toBe("January, March to April and June");
  });

  it("fees are one figure once a month cannot separate them", () => {
    expect(w.build().incomeByType.filter((i) => i.group === "fees")).toEqual([{ key: "fees", label: "Fees", group: "fees", total: 14_100 }]);
    expect(w.build({ month: "2027-04" }).incomeByType.map((i) => i.key)).toEqual(["dues", "late_fee"]);
  });

  it("bank rows and the QuickBooks line are about the recorded months", () => {
    const bankRows = [{ amount: -5, date: "2027-03-02" }, { amount: -7, date: "2027-04-02" }];
    expect(w.build({ bankRows, quickbooksLeads: true })).toMatchObject({ atBankNoCategory: { count: 1, total: 7 }, quickbooksLeads: true });
    expect(w.build({ bankRows, quickbooksLeads: true, month: "2027-03" })).toMatchObject({ atBankNoCategory: null, quickbooksLeads: false, totalsOnly: true });
  });
});

describe("4. a row for another month is counted exactly once", () => {
  // A January deposit for December and a December deposit for January, whichever source each month has.
  const rows = [
    row("a", "2026-12-28", 48_000, [line(48_000, "owner_payment", "dues", { forMonths: [{ month: "2027-01", cents: 48_000 }] })]),
    row("b", "2027-01-03", 31_000, [line(31_000, "owner_payment", "dues", { forMonths: [{ month: "2026-12", cents: 31_000 }] })]),
  ];
  const pastYears = [2026, 2027].map((year) => ({ year, entries: pastYearFigures({ year, startMonth: 1, rows, datedBy: "bank" }) }));
  const total = (over: Partial<FinancesInput>) =>
    [2026, 2027].map((year) => buildFinances({ viewer: "board", allocations: [], requestTypes: new Map(), expenses: [], funds: FUNDS, startMonth: 1, today: "2027-03-15", booksStart: "2027-02-01", pastYears, year, ...over }).moneyIn);

  it("both from statements, and with either side typed from its own bank statement", () => {
    expect(total({})).toEqual([480, 310]);
    expect(total({ typedMonths: [typedMonth("2027-01", 310, 0, 0)] })).toEqual([480, 310]);
    expect(total({ typedMonths: [typedMonth("2026-12", 480, 0, 0)] })).toEqual([480, 310]);
  });

  it("unlabelled money stays in its own month, and a part-labelled row counts whole", () => {
    const loose = [row("x", "2026-02-01", 1_000), row("y", "2026-03-05", 700, [line(200, "owner_payment", "dues")]), row("z", "2026-03-09", -300, [line(-300, "transfer")])];
    expect(pastYearFigures({ year: 2026, startMonth: 1, rows: loose, datedBy: "bank" }).map((e) => [e.date, e.direction, e.amount, e.category])).toEqual([
      ["2026-03-05", "in", 2, "dues"], ["2026-02-01", "in", 10, "not_labelled"], ["2026-03-05", "in", 5, "not_labelled"],
    ]);
  });
});

describe("5. gaps between balances", () => {
  const w = world("2027-01", 1);
  const books = (over: Record<string, unknown>) => ({ balances: { ...w.input.balances!, books: { ...w.input.balances!.books!, ...over } } });
  const shape = (a: FinancesAnswer) => a.gaps.map((g) => [g.from, g.kind, g.difference, g.explained, g.reason, g.reasonMonth]);

  it("equal: nothing. Different and not explained: both figures", () => {
    expect(w.build(books({ totalCents: 5_600_000 })).gaps).toEqual([]);
    expect(shape(w.build(books({ unclearedCents: 10_000 })))).toEqual([["2027-03", "different", 750, false, null, null]]);
    expect(shape(w.build(books({ totalCents: 5_610_000, unclearedCents: 5_000, inTransitCents: 15_000 })))).toEqual([["2027-03", "different", 100, true, null, null]]);
  });

  it("typed: began with the closing balance less money in, plus money out", () => {
    // March typed: closing 56,000, in 14,500, out 10,000 began at 51,500, as February ended.
    expect(shape(w.build({ typedMonths: [typedMonth("2027-03", 14_500, 10_000, 56_000)] }))).toEqual([["2027-03", "different", 750, true, null, null]]);
    expect(shape(w.build({ typedMonths: [typedMonth("2027-03", 14_500, 10_100, 56_000)] }))[0]).toEqual(["2027-02", "different", 100, false, null, null]);
  });

  it("the recorded balance runs on through a month shown as typed", () => {
    // April recorded nets 4,750 on 55,250: May begins at 60,000.
    const april = w.build({ today: "2027-05-20", typedMonths: [typedMonth("2027-04", 14_000, 9_250, 60_000)] });
    expect(shape(april).filter(([from]) => from === "2027-04")).toEqual([]);
    const off = w.build({ today: "2027-05-20", typedMonths: [typedMonth("2027-04", 14_000, 9_250, 60_001)] });
    expect(off.gaps.at(-1)).toMatchObject({ from: "2027-04", to: "2027-05", endedWith: 60_001, beganWith: 60_000, explained: false });
  });

  it("unknown, for each reason; owners are told nothing", () => {
    const noStatement = { balances: { ...w.input.balances!, rows: [...w.input.balances!.rows, { accountId: "sav", date: "2027-02-02", cents: 5 }] } };
    const cases: Array<[Partial<FinancesInput>, string, string]> = [
      [books({ open: false }), "books_not_open", "2027-04"],
      [{ quickbooksLeads: true }, "quickbooks", "2027-04"],
      [noStatement, "no_statement", "2027-03"],
    ];
    for (const [over, reason, month] of cases) {
      const a = w.build(over);
      expect(a.gaps.at(-1)).toMatchObject({ from: "2027-03", to: "2027-04", kind: "unknown", reason, reasonMonth: month, endedWith: null });
      expect(w.build({ ...over, viewer: "owner" }).gaps).toEqual([]);
    }
    const hole = world("2027-01", 1, {}, { through: 2 }).build();
    expect(shape(hole)).toEqual([["2027-02", "unknown", null, false, "no_records", "2027-03"], ["2027-03", "unknown", null, false, "no_records", "2027-03"]]);
  });

  it("says nothing of the months before the first records, or after the last", () => {
    expect(w.build({ pastYears: [] }).gaps).toEqual([]);
  });

  it("a picked month has the gaps at its two ends; one fund picked has none", () => {
    expect(w.build({ month: "2027-03" }).gaps).toHaveLength(1);
    expect(w.build({ month: "2027-04" }).gaps).toHaveLength(1);
    expect(w.build({ month: "2027-02" }).gaps).toEqual([]);
    expect(w.build({ fund: "f-op" }).gaps).toEqual([]);
  });

  it("an owner with a hidden fund is told the balances differ, with no amount anywhere", () => {
    const a = w.build({ viewer: "owner", funds: w.input.funds.map((f) => ({ ...f, owner_visible: f.id === "f-op" })) });
    expect(a.gaps).toEqual([{ from: "2027-03", to: "2027-04", kind: "different", endedWith: null, beganWith: null, difference: null, explained: false, reason: null, reasonMonth: null }]);
    const json = JSON.stringify(a);
    for (const n of ["55250", "750", "56000", "5600000", "5525000", "chk"]) expect(json).not.toMatch(new RegExp(`(?<![0-9])${n}(?![0-9])`));
  });
});

describe("6. months with no records", () => {
  const budgets = [{ fund: null, state: "adopted", lines: [{ kind: "expense", category: "utilities", amount: "12000", months: null }] }];
  const hole = world("2027-01", 1, { budgets }, { through: 2 });

  it("are left out of the budget", () => {
    expect(linePeriodCents({ amount: 1200 }, { kind: "months", indexes: [0, 3, 3] })).toBe(20_000);
    expect(world("2027-01", 1, { budgets }).build().budget).toMatchObject({ expense: 4_000 });
    expect(hole.build().budget).toMatchObject({ expense: 3_000 });
    expect(hole.build({ month: "2027-03" }).budget).toBeNull();
  });

  it("a year with no records at all is still budgeted to today", () => {
    const empty = { pastYears: [], allocations: [], expenses: [], booksStart: null };
    expect(hole.build(empty)).toMatchObject({ budget: { expense: 4_000 }, period: { end: "2027-04-30" }, gaps: [] });
  });

  it("are left out of this year and last, on both sides", () => {
    const last = ["2026-01", "2026-03", "2026-04"].map((m) => typedMonth(m, 0, 100, 0));
    const a = hole.build({ typedMonths: last });
    expect(a.comparedMonths).toEqual(["2027-01", "2027-04"]);
    expect(a.thisYearAndLast).toEqual([
      { category: "landscaping", label: "Landscaping and grounds", thisYear: 9_000, lastYear: 0 },
      { category: "insurance", label: "Insurance", thisYear: 9_000, lastYear: 0 },
      { category: "utilities", label: "Utilities", thisYear: 250, lastYear: 200 },
    ]);
  });

  it("the year ends with its last month that has a source", () => {
    expect(hole.build({ allocations: [], expenses: [], booksStart: null }).period).toMatchObject({ kind: "year_to_date", end: "2027-02-28" });
  });

  it("the opening note is for a period with nothing else before the opening", () => {
    expect(hole.build().openings).toEqual([]);
    expect(hole.build({ pastYears: [] }).openings).toHaveLength(2);
  });
});

describe("the words on screen (§3)", () => {
  const w = world("2027-01", 1);

  it("says one line per run of months, and the totals line", () => {
    const a = w.build();
    expect(sourceLines(a).map((l) => `${l.months}: ${l.words}`)).toEqual(["January to March 2027: from bank statements", "April 2027: recorded in HOA Connect"]);
    expect(totalsLine(a)).toContain("show totals only");
    expect(periodWords(a)).toBe("Year to date");
    expect(comparedLine(a)).toBeNull();
    expect(stripedLine(a)).toBeNull();
  });

  it("tags unshared statements and typed-over-recorded months", () => {
    const a = world("2027-01", 1, {}, { shared: false }).build({ typedMonths: [typedMonth("2027-04", 1, 1, 1)] });
    expect(sourceLines(a).map((l) => l.words)).toEqual(["from bank statements, not shared with owners", "entered by the board. Money recorded for this month is not counted."]);
  });

  it("words each gap", () => {
    const [g] = w.build().gaps;
    expect(gapText(g!)).toMatch(/^The balances do not match between March and April 2027\. March ended with \$/);
    expect(gapText({ ...g!, difference: null, endedWith: null, beganWith: null })).toBe("The balances do not match between March and April 2027. The board can tell you more.");
    expect(gapText({ ...g!, kind: "unknown", reason: "no_statement", reasonMonth: "2027-03" })).toBe("March and April 2027 can't be compared: no statement gives March's closing balance.");
  });

  it("covered payment fees are a vendor row, so the rows add up to money out", () => {
    const fee = { date: `${w.m(3)}-10`, direction: "out" as const, amount: 5, category: "bank_fees", fund: null, coveredFee: { paymentId: "p1" } };
    const a = w.build({ coveredFees: [fee] });
    expect(a.byVendor!.find((v) => v.kind === "fees")?.total).toBe(5);
    expect(sum(a.byVendor!)).toBe(a.moneyOut);
  });
});
