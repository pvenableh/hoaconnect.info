/**
 * Expenses a feed outflow could be (docs/spec-bank-accounts.md §5, Q9).
 * Pure. Suggestions only: a person links one by hand.
 *
 * Paid expenses whose amount equals the outflow, dated (paid date, else the
 * expense date) within `windowDays` (10) of the row either way, nearest
 * first, then by id. A row that is not an open outflow has none.
 */
import { cents } from "#core/shared/money/charge-corrections";
import { daysBetween, type FeedRow } from "#core/shared/bank/pairing";

export interface ExpenseFacts {
  id: string;
  status?: string | null;
  /** Dollars, as Directus returns them. */
  amount: unknown;
  paid_date?: string | null;
  expense_date?: string | null;
}

export function expenseCandidates(
  row: FeedRow,
  expenses: readonly ExpenseFacts[],
  windowDays = 10,
): Array<{ expenseId: string; days: number }> {
  const c = cents(row.amount);
  if (c >= 0 || row.removed_at || (row.match_kind ?? "none") !== "none") return [];
  const out: Array<{ expenseId: string; days: number }> = [];
  for (const e of expenses) {
    if (e.status !== "paid") continue;
    if (cents(e.amount) !== -c) continue;
    const date = e.paid_date ?? e.expense_date;
    if (!date) continue;
    const days = Math.abs(daysBetween(date, row.date));
    if (days <= windowDays) out.push({ expenseId: e.id, days });
  }
  return out.sort((x, y) => x.days - y.days || (x.expenseId < y.expenseId ? -1 : x.expenseId > y.expenseId ? 1 : 0));
}
