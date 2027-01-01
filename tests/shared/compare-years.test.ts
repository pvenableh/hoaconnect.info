/** Compare Years (docs/spec-finance-dashboard.md §10): the figures, what may be said of them, and what an owner is not told. */
import { describe, expect, it } from "vitest";
import { pastYearFigures } from "#core/shared/bank/past-year-figures";
import { missingStatementMonths, type StatementSpan } from "#core/shared/bank/statement-gaps";
import { changeDateProblem, budgetVersions, withVersion } from "#core/shared/finance/budget-versions";
import { buildCompareYears, compareSentence, monthsText, verdictOf, type CompareInput } from "#core/shared/reporting/compare-years";
import { buildFinances, fiscalMonths } from "#core/shared/reporting/finances";

const OP = "f-op";
const ROOFER = { id: "v-roof", company: "Roof Co" };
const AGENT = { id: "v-ins", company: "Sunrise Insurance" };
const funds = [
  { id: OP, name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: "2027-01-01" },
  { id: "f-res", name: "Reserve", kind: "reserve", status: "active", owner_visible: false, opening_balance_date: "2027-01-01" },
];
const line = (dollars: number, category: string, extra: Record<string, unknown> = {}) => ({ cents: -dollars * 100, kind: "expense", unitId: null, fundId: null, category, forMonths: null, confirmed: true, vendor: null, ...extra });
const row = (id: string, date: string, dollars: number, lines: any[] = []) => ({ id, date, cents: -dollars * 100, name: "", accountId: "a-1", lines });
const rows = [
  row("r1", "2025-03-10", 900, [line(900, "insurance", { vendor: AGENT })]),
  row("r2", "2025-06-10", 5000, [line(1000, "maintenance", { vendor: ROOFER }), line(4000, "maintenance", { vendor: ROOFER })]),
  row("r3", "2026-03-10", 1200, [line(1200, "insurance", { vendor: AGENT })]),
  row("r4", "2026-05-01", 300),
  row("r5", "2026-07-01", 700, [line(700, "reserve_projects")]),
  row("r6", "2026-08-01", 250, [line(250, "other", { vendor: { id: "v-pat", company: "Pat Owner", hoa_member: "m-1" } })]),
];
/** One account, a statement a month, every balance meeting the next. */
const spansFor = (from: string, to: string, closes = 5_000_000): StatementSpan[] => {
  let at = closes;
  return [2025, 2026].flatMap((y) => fiscalMonths(y, 1)).filter((m) => m >= from && m <= to).map((m) => {
    const openingCents = at;
    at += rows.filter((r) => r.date.startsWith(m)).reduce((s, r) => s + r.cents, 0);
    const end = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).toISOString().slice(0, 10);
    return { accountId: "a-1", start: `${m}-01`, end, openingCents, closingCents: at };
  });
};
const past = (year: number, months = fiscalMonths(year, 1)) => ({ year, shared: true, months, entries: pastYearFigures({ year, startMonth: 1, rows, operatingFundId: OP, datedBy: "bank", detail: true }).filter((e) => months.includes(e.date.slice(0, 7))) });
const exp = (category: string, amount: number) => ({ kind: "expense", category, amount, months: null });
const base = (over: Partial<CompareInput> = {}): CompareInput => ({
  viewer: "board",
  allocations: [],
  requestTypes: new Map(),
  expenses: [],
  funds,
  startMonth: 1,
  today: "2027-03-15",
  booksStart: "2027-01-01",
  pastYears: [past(2025), past(2026)],
  spans: spansFor("2025-01", "2026-12"),
  rows,
  budgets: [
    { year: 2025, fund: null, state: "adopted", lines: [exp("insurance", 1000), exp("maintenance", 2000)], earlierVersions: [{ changed_on: "2025-01-22", reason: "Insurance came in lower", lines: [exp("insurance", 3000), exp("maintenance", 2000)] }] },
    { year: 2026, fund: OP, state: "adopted", lines: [exp("insurance", 1000), exp("other", 2000), exp("reserve_projects", 900)] },
  ],
  projectPayments: [{ row: "r2", project: "p-roof", amount: "4200.00" }],
  projects: [{ id: "p-roof", title: "Roof" }],
  ownersSeeVendors: true,
  memberNames: new Set(["pat owner"]),
  ...over,
});
const category = (a: ReturnType<typeof buildCompareYears>, key: string) => a.categories.find((c) => c.key === key)!;

describe("the years", () => {
  it("compares with the latest budget and keeps the first beside it", () => {
    const a = buildCompareYears(base());
    expect(a.years.map((y) => y.year)).toEqual([2025, 2026]);
    expect(a.years[0]).toMatchObject({ budget: 3000, firstBudget: 5000, spent: 1700, verdict: "under", atLeast: false, changes: [{ on: "2025-01-22", reason: "Insurance came in lower", from: 5000, to: 3000 }] });
    expect(category(a, "insurance")).toMatchObject({ spent: [900, 1200], budget: [1000, 1000], firstBudget: [3000, null], verdict: ["under", "over"] });
  });

  it("keeps projects apart, in the spending and the budget, and splits a payment by amount", () => {
    const a = buildCompareYears(base());
    expect(a.years.map((y) => y.projects)).toEqual([4200, 700]);
    expect(category(a, "maintenance")).toMatchObject({ spent: [800, 0], toProjects: [4200, 0] });
    expect(a.years[1]).toMatchObject({ budget: 3000, projectBudget: 900, notLabelled: 300 });
    expect(a.categories.some((c) => c.key === "reserve_projects" || c.key === "not_labelled")).toBe(false);
    expect(a.projects).toEqual([{ id: "p-roof", title: "Roof", spent: [4200, 0] }, { id: null, title: "Not connected to a project", spent: [0, 700] }]);
  });

  it("adds up to money out on Finances, and vendors add up to the year", () => {
    const a = buildCompareYears(base());
    for (const [i, y] of a.years.entries()) {
      const fin = buildFinances({ ...base(), budgets: [], year: y.year, fund: OP } as never);
      expect(y.spent + y.projects + y.notLabelled).toBeCloseTo(fin.moneyOut, 2);
      expect(a.payees!.reduce((s, p) => s + p.spent[i]!, 0)).toBeCloseTo(y.spent, 2);
      expect(a.categories.reduce((s, c) => s + c.spent[i]!, 0)).toBeCloseTo(y.spent, 2);
    }
    expect(a.payees!.find((p) => p.key === "v-ins")).toMatchObject({ name: "Sunrise Insurance", spent: [900, 1200] });
  });

  it("adds the current year by its finished months, and cuts every year to them", () => {
    const a = buildCompareYears(base({ soFar: true, expenses: [{ id: "e1", status: "paid", amount: "80.00", category: "insurance", paid_date: "2027-02-03", vendor_ref: AGENT } as never, { id: "e2", status: "paid", amount: "999.00", category: "insurance", paid_date: "2027-03-03" } as never] }));
    expect(a.current).toEqual({ year: 2027, label: "2027", months: "January to February 2027" });
    expect(a.years.map((y) => [y.year, y.spent, y.budget])).toEqual([[2025, 0, 499.98], [2026, 0, 499.98], [2027, 80, null]]);
    expect(buildCompareYears(base({ soFar: true, today: "2027-01-20" }))).toMatchObject({ current: null, soFar: false });
  });
});

describe("what may be said", () => {
  it("over on labelled spending alone, under only when nothing could change it", () => {
    expect(verdictOf(101, 100, 0, true)).toBe("over");
    expect(verdictOf(90, 100, 10, false)).toBe("under");
    expect(verdictOf(90, 100, 11, false)).toBe("unsure");
    expect(verdictOf(90, 100, 0, true)).toBe("unsure");
    expect(verdictOf(100, 100, 0, false)).toBe("on");
    expect(verdictOf(5, null, 0, false)).toBe("none");
  });

  it("finds one account's missing statements although another has records", () => {
    const second: StatementSpan[] = [
      { accountId: "a-2", start: "2025-01-01", end: "2025-02-28", openingCents: 100, closingCents: 900 },
      { accountId: "a-2", start: "2025-09-01", end: "2026-12-31", openingCents: 400, closingCents: 0 },
    ];
    const a = buildCompareYears(base({ spans: [...spansFor("2025-01", "2026-12"), ...second] }));
    expect(a.years[0]).toMatchObject({ atLeast: true, verdict: "unsure", missingStatements: [{ accounts: 1, months: "March to August 2025" }] });
    expect(a.years[1]).toMatchObject({ atLeast: false, missingStatements: [] });
  });

  it("money waiting at the bank can leave a year unsaid; its amount is the board's", () => {
    const input = { booksStart: "2026-01-01", pastYears: [past(2025)], funds: funds.map((f) => ({ ...f, opening_balance_date: "2026-01-01" })), bankRows: [{ amount: "-5000", date: "2026-04-04", match_kind: "none" }] };
    expect(buildCompareYears(base(input)).years.find((y) => y.year === 2026) ?? null).toBeNull();
    const expenses = [{ id: "e", status: "paid", amount: "10", category: "insurance", paid_date: "2026-02-02" } as never];
    expect(buildCompareYears(base({ ...input, expenses })).years[1]).toMatchObject({ verdict: "unsure", notRecorded: 5000 });
    expect(buildCompareYears(base({ ...input, expenses, viewer: "owner" })).years[1]).toMatchObject({ verdict: "unsure", notRecorded: null });
  });

  it("says it in a sentence, over the years shown", () => {
    const a = buildCompareYears(base({ budgets: [{ year: 2025, fund: null, state: "adopted", lines: [exp("insurance", 100)] }] }));
    expect(compareSentence(a, [0, 1], (n) => `$${n}`)).toBe("Over budget in 2025. Repairs and maintenance changed the most: $800 less in 2026 than in 2025.");
    expect(compareSentence(a, [1], (n) => `$${n}`)).toBe("No year here can be compared with a budget yet.");
  });
});

describe("an owner", () => {
  it("is not told of a project they can't see: its money stays in its category", () => {
    const a = buildCompareYears(base({ viewer: "owner", projects: [] }));
    expect(a.projects).toBeNull();
    expect(a.years[0]!.projects).toBe(0);
    expect(category(a, "maintenance")).toMatchObject({ spent: [5000, 0], toProjects: [0, 0] });
    expect(JSON.stringify(a)).not.toContain("p-roof");
  });

  it("sees vendors only when shown, never an owner's name, no draft and no hidden fund", () => {
    const open = buildCompareYears(base({ viewer: "owner", fund: "f-res", budgets: [{ year: 2026, fund: OP, state: "draft", lines: [exp("insurance", 1)] }] }));
    expect(open.fund).toBe(OP);
    expect(open.funds.map((f) => f.id)).toEqual([OP]);
    expect(open.years[1]).toMatchObject({ budget: null, draft: false });
    expect(JSON.stringify(open)).not.toContain("Pat Owner");
    expect(open.payees!.find((p) => p.kind === "owner_refunds")).toMatchObject({ spent: [0, 250] });
    const shut = buildCompareYears(base({ viewer: "owner", ownersSeeVendors: false }));
    expect(shut.payees).toBeNull();
    expect(JSON.stringify(shut)).not.toMatch(/Sunrise|Roof Co/);
  });

  it("reads only the months shared", () => {
    const a = buildCompareYears(base({ viewer: "owner", pastYears: [past(2026, ["2026-01", "2026-02", "2026-03"])] }));
    expect(a.years).toHaveLength(1);
    expect(a.years[0]).toMatchObject({ year: 2026, spent: 1200, atLeast: true, noRecords: "April to December 2026", notLabelled: 0 });
  });
});

describe("missing statements", () => {
  const find = (spans: Array<Partial<StatementSpan>>, own: any[] = []) => missingStatementMonths(spans.map((s) => ({ accountId: "a", openingCents: 0, closingCents: 0, ...s }) as StatementSpan), own, "2025-01", "2025-06").get("a") ?? [];
  it("not where the balances meet, a closed account ended, or a feed has rows", () => {
    expect(find([{ start: "2025-01-01", end: "2025-01-31", closingCents: 500 }, { start: "2025-04-01", end: "2025-04-30", openingCents: 500 }])).toEqual([]);
    expect(find([{ start: "2025-01-01", end: "2025-04-30", closingCents: 5 }], [{ accountId: "a", date: "2025-05-02", cents: 1 }, { accountId: "a", date: "2025-06-02", cents: 1 }])).toEqual([]);
  });
  it("at either end while money is in it, and by whole months when a balance is not known", () => {
    expect(find([{ start: "2025-03-01", end: "2025-04-30", openingCents: 7, closingCents: 7 }])).toEqual(["2025-01", "2025-02", "2025-05", "2025-06"]);
    expect(find([{ start: "2025-01-01", end: "2025-01-15", closingCents: null }, { start: "2025-03-10", end: "2025-06-30" }])).toEqual(["2025-02"]);
  });
  it("names the months in runs", () => expect(monthsText(["2025-03", "2025-02", "2025-06"])).toBe("February to March 2025 and June 2025"));
});

describe("a budget's earlier figures", () => {
  const v = (changed_on: string, amount: number) => ({ changed_on, reason: "x", lines: [{ kind: "expense" as const, category: "insurance", amount, months: null }] });
  it("keeps the first figures of a day, in order, and skips what it can't read", () => {
    expect(withVersion([v("2025-01-22", 9)], v("2025-01-22", 5))).toEqual([v("2025-01-22", 9)]);
    expect(withVersion([v("2025-01-22", 9)], v("2025-03-01", 5))).toHaveLength(2);
    expect(budgetVersions(JSON.stringify([v("2025-03-01", 5), { changed_on: "soon" }, v("2025-01-22", 9)])).map((x) => x.changed_on)).toEqual(["2025-01-22", "2025-03-01"]);
    expect(budgetVersions(null)).toEqual([]);
  });
  it("a change is not in the future or before the last one", () => {
    expect(changeDateProblem([], "2025-02-02", "2025-02-01")).toContain("future");
    expect(changeDateProblem([v("2025-01-22", 9)], "2025-01-01", "2025-02-01")).toContain("later change");
    expect(changeDateProblem([v("2025-01-22", 9)], "2025-01-22", "2025-02-01")).toBeNull();
  });
});
