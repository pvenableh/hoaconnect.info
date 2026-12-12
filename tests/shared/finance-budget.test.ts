/**
 * core/shared/finance/budget.ts: a line's twelve months, the budget for a
 * period, totals by category (docs/spec-finance-dashboard.md §2 test 9).
 */
import { describe, it, expect } from "vitest";
import { budgetByCategory, budgetTotal, fiscalMonthIndex, lineMonths, lineMonthsCents, linePeriodCents } from "#core/shared/finance/budget";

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
