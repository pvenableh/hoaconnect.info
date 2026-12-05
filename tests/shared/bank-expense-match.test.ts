import { describe, expect, it } from "vitest";
import { expenseCandidates } from "#core/shared/bank/expense-match";

const row = { id: "r", account: "chk", amount: -120, date: "2026-12-10", match_kind: "none" };

describe("expenseCandidates (Q9: suggestions, linked by hand)", () => {
  it("paid expenses of equal amount within 10 days either way, nearest first", () => {
    expect(
      expenseCandidates(row, [
        { id: "far", status: "paid", amount: "120.00", paid_date: "2026-12-20" },
        { id: "near", status: "paid", amount: 120, paid_date: "2026-12-09" },
        { id: "byExpenseDate", status: "paid", amount: 120, expense_date: "2026-12-12" },
        { id: "out", status: "paid", amount: 120, paid_date: "2026-11-29" },
        { id: "other", status: "paid", amount: 120.01, paid_date: "2026-12-10" },
        { id: "approved", status: "approved", amount: 120, paid_date: "2026-12-10" },
      ]),
    ).toEqual([
      { expenseId: "near", days: 1 },
      { expenseId: "byExpenseDate", days: 2 },
      { expenseId: "far", days: 10 },
    ]);
  });

  it("an inflow, a removed row or a matched row has none", () => {
    const e = [{ id: "e", status: "paid", amount: 120, paid_date: "2026-12-10" }];
    expect(expenseCandidates({ ...row, amount: 120 }, e)).toEqual([]);
    expect(expenseCandidates({ ...row, removed_at: "2026-12-11" }, e)).toEqual([]);
    expect(expenseCandidates({ ...row, match_kind: "expense" }, e)).toEqual([]);
    expect(expenseCandidates(row, e, 0)).toEqual([{ expenseId: "e", days: 0 }]);
  });
});
