import { describe, expect, it } from "vitest";
import { yearExpenseTotal } from "../../core/shared/reporting/year-expenses";

const year = { start: "2026-01-01", end: "2026-12-31" };

describe("yearExpenseTotal (Reports › Income vs expenses)", () => {
  it("counts covered online payment fees beside typed expenses, once each", () => {
    const expenses = [{ amount: 15, expense_date: "2026-12-05" }];
    const fees = [
      { date: "2026-12-17", amount: 7.55 },
      { date: "2026-12-17", amount: 9 },
    ];
    expect(yearExpenseTotal(expenses, fees, year)).toBe(31.55);
  });

  it("shows the covered fees when nothing is typed (payments-test: $16.55)", () => {
    expect(yearExpenseTotal([], [{ date: "2026-12-17", amount: 7.55 }, { date: "2026-12-17", amount: 9 }], year)).toBe(16.55);
  });

  it("leaves out rows and fees outside the fiscal year", () => {
    const expenses = [{ amount: 40, expense_date: "2025-12-31" }, { amount: 10, date_created: "2026-03-02T10:00:00Z" }];
    const fees = [{ date: "2027-01-01", amount: 3 }, { date: "2026-01-01", amount: 1.1 }];
    expect(yearExpenseTotal(expenses, fees, year)).toBe(11.1);
  });

  it("adds in cents, so dollars never drift", () => {
    const fees = Array.from({ length: 10 }, () => ({ date: "2026-06-01", amount: 0.1 }));
    expect(yearExpenseTotal([], fees, year)).toBe(1);
  });
});
