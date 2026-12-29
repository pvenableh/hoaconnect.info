/**
 * FD.5: a shared past year read beside live years (docs/plan-finance-dashboard.md §5):
 * its own year, never summed with a live one, figures only.
 */
import { describe, it, expect } from "vitest";
import { buildFinances, type FinancesInput } from "#core/shared/reporting/finances";
import { financesCsv } from "#core/shared/finance/finances-csv";
import { pastYearFigures } from "#core/shared/bank/past-year-figures";

const OP = "f-op";
const funds = [{ id: OP, name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: "2027-01-01" }];
const row = (id: string, date: string, cents: number, lines: any[] = []) => ({ id, date, cents, name: "", accountId: "a-1", lines });
const line = (cents: number, kind: string, category: string | null = null, extra: Record<string, unknown> = {}) => ({ cents, kind, unitId: null, fundId: null, category, forMonths: null, confirmed: true, ...extra });

const rows2026 = [
  row("r1", "2026-03-10", -50000, [line(-50000, "expense", "insurance")]),
  row("r2", "2026-04-01", 80000, [line(80000, "owner_payment", "dues")]),
  row("r3", "2026-05-01", -6000), // not labelled yet
  row("r4", "2026-06-01", 30000), // money in, not labelled yet
];
const past2026 = { year: 2026, entries: pastYearFigures({ year: 2026, startMonth: 1, rows: rows2026, operatingFundId: OP }) };

const base = (over: Partial<FinancesInput> = {}): FinancesInput => ({
  viewer: "board",
  allocations: [{ kind: "payment", amount: "400.00", date: "2027-02-01", fund: null, payment_request: "c1", transaction: { method: "card" } } as never],
  requestTypes: new Map([["c1", "monthly_dues"]]),
  expenses: [{ id: "e1", status: "paid", title: "Mowing", amount: "120.00", category: "insurance", fund: null, paid_date: "2027-03-01", expense_date: "2027-03-01", vendor: "Acme", vendor_ref: null } as never],
  funds,
  startMonth: 1,
  today: "2027-06-15",
  pastYears: [past2026],
  ...over,
});

describe("a shared past year", () => {
  it("sits beside live 2027 in chart 3, and in the picker, tagged", () => {
    const live = buildFinances(base({ year: 2027 }));
    expect(live.yearSources[2026]).toEqual(["statements"]);
    expect(live.years).toEqual([2027, 2026]);
    const ins = live.thisYearAndLast.find((t) => t.category === "insurance")!;
    expect(ins).toMatchObject({ thisYear: 120, lastYear: 500 });
  });

  it("reads as its own year: nothing is added across the two", () => {
    const past = buildFinances(base({ year: 2026 }));
    const live = buildFinances(base({ year: 2027 }));
    expect(past.moneyIn).toBe(1100);
    expect(past.moneyOut).toBe(560);
    expect(live.moneyIn).toBe(400);
    expect(live.moneyOut).toBe(120);
    expect(past.months.reduce((s, m) => s + m.expense, 0)).toBe(560);
    // YP.1 (§2.6): the year ends with its last month that has records.
    expect(past.period).toMatchObject({ kind: "year_to_date", end: "2026-06-30" });
  });

  it("shows dollars not yet labelled as one bar each way", () => {
    const past = buildFinances(base({ year: 2026 }));
    expect(past.byCategory.filter((c) => c.category === "not_labelled")).toEqual([{ category: "not_labelled", label: "Not yet labelled", total: 60, budget: null }]);
    expect(past.incomeByType.find((i) => i.key === "not_labelled")).toMatchObject({ label: "Not yet labelled", total: 300 });
    expect(past.incomeByType.find((i) => i.key === "dues")?.total).toBe(800);
  });

  it("has no vendors, no lines, no bank line and no budget marks without a budget", () => {
    const past = buildFinances(base({ year: 2026, category: "insurance", bankRows: [{ amount: -5, date: "2026-03-01", match_kind: "none" }] }));
    expect(past.byVendor).toBeNull();
    expect(past.lines).toEqual([]);
    expect(past.atBankNoCategory).toBeNull();
    expect(past.budget).toBeNull();
    expect(past.byCategory.every((c) => c.budget === null)).toBe(true);
  });

  it("takes a budget entered for that year", () => {
    const past = buildFinances(base({ year: 2026, budgets: [{ fund: null, state: "adopted", lines: [{ kind: "expense", category: "insurance", amount: "1200", months: null }] }] }));
    // YP.1 (§2.5): only the four months with records, March to June, are budgeted.
    expect(past.budget).toMatchObject({ expense: 400, status: "over" });
  });

  it("is absent when it was not shared, for an owner as for the board", () => {
    for (const viewer of ["owner", "board"] as const) {
      const r = buildFinances(base({ viewer, pastYears: [], year: 2026 }));
      expect(r.yearSources[2026]).not.toContain("statements");
      expect(r.years).toEqual([2027]);
      expect(r.moneyOut).toBe(0);
    }
  });

  it("gives an owner figures only: no id or name anywhere", () => {
    const json = JSON.stringify(buildFinances(base({ viewer: "owner", year: 2026, category: "insurance" })));
    for (const x of ["r1", "r2", "a-1", "Acme", "unit"]) expect(json).not.toContain(x);
  });

  it("yields to a year with live money in it, never merging", () => {
    const r = buildFinances(base({ year: 2026, pastYears: [{ year: 2027, entries: past2026.entries.map((e) => ({ ...e, date: e.date.replace("2026", "2027") })) }] }));
    expect(r.yearSources[2026]).not.toContain("statements");
    const live = buildFinances(base({ year: 2027, pastYears: [{ year: 2027, entries: past2026.entries.map((e) => ({ ...e, date: e.date.replace("2026", "2027") })) }] }));
    expect(live.moneyIn).toBe(400);
  });

  it("works for a fiscal year starting in July", () => {
    // FY 2026 = Jul 2025 – Jun 2026: the March row is in it, a September row is FY 2027.
    const rows = [row("r1", "2026-03-10", -50000, [line(-50000, "expense", "insurance")]), row("r2", "2025-09-01", -1000, [line(-1000, "expense", "utilities")]), row("r3", "2026-09-01", -2000, [line(-2000, "expense", "utilities")])];
    const entries = pastYearFigures({ year: 2026, startMonth: 7, rows, operatingFundId: OP });
    const r = buildFinances(base({ startMonth: 7, year: 2026, today: "2027-02-01", allocations: [], expenses: [], pastYears: [{ year: 2026, entries }] }));
    expect(r.moneyOut).toBe(510);
    expect(r.months[0]).toMatchObject({ month: "2025-07" });
    expect(r.yearLabel).toContain("FY 2026");
  });

  it("is hidden only by money that counts: an expense before a fund's opening date does not make the year live, whatever fund is picked", () => {
    const stray = { id: "e0", status: "paid", title: "Old", amount: "50.00", category: "admin", fund: null, paid_date: "2026-12-01", expense_date: "2026-12-01", vendor: null, vendor_ref: null } as never;
    const opened = [{ ...funds[0]!, opening_balance_date: "2027-01-01" }, { id: "f-res", name: "Reserve", kind: "reserve", status: "active", owner_visible: true, opening_balance_date: "2027-01-01" }];
    const pastEntries = [{ date: "2026-03-10", direction: "out" as const, amount: 500, category: "insurance", fund: OP }];
    for (const fund of [null, OP, "f-res"]) {
      const r = buildFinances(base({ year: 2026, funds: opened, expenses: [stray], allocations: [], pastYears: [{ year: 2026, entries: pastEntries }], fund }));
      expect(r.yearSources[2026]).toEqual(["statements"]);
      expect(r.moneyOut).toBe(fund === "f-res" ? 0 : 500);
    }
  });

  it("reads past fees as Fees to the board and the owner, in the CSV too", () => {
    const rows = [row("r1", "2026-05-01", 4000, [line(4000, "owner_payment", "late_fee")])];
    const entries = pastYearFigures({ year: 2026, startMonth: 1, rows, operatingFundId: OP });
    for (const viewer of ["board", "owner"] as const) {
      const r = buildFinances(base({ viewer, year: 2026, pastYears: [{ year: 2026, entries }] }));
      expect(r.incomeByType).toEqual([{ key: "fees", label: "Fees", group: "fees", total: 40 }]);
      if (viewer === "board") {
        const csv = financesCsv(r);
        expect(csv).toContain("Fees");
        expect(csv).not.toContain("Late fees");
      }
    }
  });
});
