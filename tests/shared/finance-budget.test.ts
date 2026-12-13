/**
 * core/shared/finance/budget.ts: a line's twelve months, the budget for a
 * period, totals by category (docs/spec-finance-dashboard.md §2 test 9).
 */
import { describe, it, expect } from "vitest";
import { budgetByCategory, budgetTotal, fiscalMonthIndex, lineMonths, lineMonthsCents, linePeriodCents, startFromLines, normalizeBudgetLines, budgetChanges } from "#core/shared/finance/budget";

const INSURANCE = { kind: "expense", category: "insurance", amount: "40000.00", months: [20000, 0, 0, 0, 0, 0, 20000, 0, 0, 0, 0, 0] };
const LANDSCAPING = { kind: "expense", category: "landscaping", amount: "30000.00", months: null };

describe("lineMonths", () => {
  it("spreads the year evenly, cents exact, the remainder on the last month", () => {
    expect(lineMonths(LANDSCAPING)).toEqual(Array(12).fill(2500));
    const odd = lineMonthsCents({ amount: "1000.00" });
    expect(odd.slice(0, 11)).toEqual(Array(11).fill(8333));
    expect(odd[11]).toBe(8337);
    expect(odd.reduce((s, c) => s + c, 0)).toBe(100000);
  });

  it("uses typed months when there are twelve, also as JSON text", () => {
    expect(lineMonths(INSURANCE)).toEqual([20000, 0, 0, 0, 0, 0, 20000, 0, 0, 0, 0, 0]);
    expect(lineMonths({ amount: 1200, months: JSON.stringify(Array(12).fill("100.00")) })).toEqual(Array(12).fill(100));
    // Eleven months is not a list of months: the even spread.
    expect(lineMonths({ amount: 1200, months: Array(11).fill(1) })).toEqual(Array(12).fill(100));
  });
});

describe("the budget for a period", () => {
  it("to date in March: Insurance's January half and three even months of Landscaping (test 9)", () => {
    const through = { kind: "to_date", through: fiscalMonthIndex("2027-03", 1) } as const;
    expect(linePeriodCents(INSURANCE, through)).toBe(2_000_000);
    expect(linePeriodCents(LANDSCAPING, through)).toBe(750_000);
    expect(budgetTotal([INSURANCE, LANDSCAPING], through, "expense")).toBe(27500);
    expect(Object.fromEntries(budgetByCategory([INSURANCE, LANDSCAPING], through, "expense"))).toEqual({ insurance: 20000, landscaping: 7500 });
  });

  it("one month, and the year whole", () => {
    expect(linePeriodCents(INSURANCE, { kind: "month", index: 6 })).toBe(2_000_000);
    expect(linePeriodCents(INSURANCE, { kind: "month", index: 2 })).toBe(0);
    expect(budgetTotal([INSURANCE, LANDSCAPING], { kind: "to_date", through: 11 }, "expense")).toBe(70000);
  });

  it("keeps income and expense lines apart, and sums lines of one category", () => {
    const lines = [LANDSCAPING, { kind: "income", category: "dues", amount: 172800 }, { kind: "expense", category: "landscaping", amount: 1200 }];
    expect(budgetTotal(lines, { kind: "month", index: 0 }, "income")).toBe(14400);
    expect(budgetByCategory(lines, { kind: "month", index: 0 }, "expense").get("landscaping")).toBe(2600);
  });

  it("no lines is zero", () => {
    expect(budgetTotal([], { kind: "to_date", through: 5 }, "expense")).toBe(0);
  });
});

describe("fiscalMonthIndex", () => {
  it("counts from the fiscal start", () => {
    expect(fiscalMonthIndex("2027-01", 1)).toBe(0);
    expect(fiscalMonthIndex("2026-07", 7)).toBe(0);
    expect(fiscalMonthIndex("2027-06", 7)).toBe(11);
    expect(fiscalMonthIndex("2027-03", 13)).toBe(2);
  });
});

describe("start from", () => {
  const actuals = {
    byCategory: [
      { category: "insurance", total: 40000 },
      { category: "landscaping", total: 100.01 },
      { category: "other", total: 0 },
    ],
    // The board's reader keeps the fee types apart; a budget line is the group.
    incomeByType: [
      { group: "dues", total: 1200 },
      { group: "fees", total: 25.1 },
      { group: "fees", total: 10.2 },
      { group: "other", total: -5 },
    ],
  };

  it("last year's actuals: one line per category, fees summed, nothing for zero or less", () => {
    expect(startFromLines("actuals", { actuals })).toEqual([
      { kind: "income", category: "dues", amount: 1200, months: null },
      { kind: "income", category: "fees", amount: 35.3, months: null },
      { kind: "expense", category: "insurance", amount: 40000, months: null },
      { kind: "expense", category: "landscaping", amount: 100.01, months: null },
    ]);
  });

  it("last year's budget keeps the typed months; blank has no lines", () => {
    const months = [20000, 0, 0, 0, 0, 0, 20000, 0, 0, 0, 0, 0];
    const previous = [{ kind: "expense", category: "insurance", amount: "40000.00", months }];
    expect(startFromLines("budget", { previous })).toEqual([{ kind: "expense", category: "insurance", amount: 40000, months }]);
    expect(startFromLines("blank", { actuals, previous })).toEqual([]);
  });
});

describe("normalizeBudgetLines", () => {
  it("typed months set the year; an even spread is stored as none", () => {
    const uneven = [100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(normalizeBudgetLines([{ category: "admin", amount: 999, months: uneven }])).toEqual([{ kind: "expense", category: "admin", amount: 100, months: uneven }]);
    expect(normalizeBudgetLines([{ category: "admin", amount: 1200, months: Array(12).fill(100) }])[0]!.months).toBeNull();
    expect(normalizeBudgetLines([{ category: "admin", amount: 0 }])).toEqual([]);
  });
});

describe("budgetChanges", () => {
  const line = (amount: number, months: number[] | null = null) => ({ kind: "expense", category: "insurance", amount, months });

  it("nothing for the same figures, text decimals or not", () => {
    expect(budgetChanges([line(1200)], [{ kind: "expense", category: "insurance", amount: "1200.00" }])).toEqual([]);
  });

  it("a new amount, a removed line, and months moved with the same year", () => {
    expect(budgetChanges([line(1200)], [line(2400)])).toMatchObject([{ category: "insurance", from: 1200, to: 2400 }]);
    expect(budgetChanges([line(1200)], [])).toMatchObject([{ from: 1200, to: 0 }]);
    const moved = [1200, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const [c] = budgetChanges([line(1200)], [line(1200, moved)]);
    expect(c).toMatchObject({ from: 1200, to: 1200, toMonths: moved });
    expect(c!.fromMonths).toEqual(Array(12).fill(100));
  });
});
