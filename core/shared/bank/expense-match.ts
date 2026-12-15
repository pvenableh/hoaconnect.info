/**
 * Expenses a feed outflow could be (docs/spec-bank-accounts.md §5, Q9).
 * Pure. Suggestions only: a person links one by hand.
 *
 * Paid expenses whose amount equals the outflow, dated (paid date, else the
 * expense date) within `windowDays` (10) of the row either way, nearest
 * first, then by id. A row that is not an open outflow has none.
 */
import { cents } from "../money/charge-corrections";
import { daysBetween, type FeedRow } from "./pairing";

export interface ExpenseFacts {
  id: string;
  status?: string | null;
  /** Dollars, as Directus returns them. */
  amount: unknown;
  paid_date?: string | null;
  expense_date?: string | null;
}

/**
 * An expense not yet paid (submitted or approved) has no paid date, so its day
 * is the expense date (the invoice's): the debit may come from 5 days before it
 * to 45 days after it (a bill is paid after it is dated). Used by Record as
 * Expense only (`includeUnpaid`); the matches list stays paid-only.
 */
export const UNPAID_WINDOW = { before: 5, after: 45 } as const;

export function expenseCandidates(
  row: FeedRow,
  expenses: readonly ExpenseFacts[],
  windowDays = 10,
  includeUnpaid = false,
): Array<{ expenseId: string; days: number }> {
  const c = cents(row.amount);
  if (c >= 0 || row.removed_at || (row.match_kind ?? "none") !== "none") return [];
  const out: Array<{ expenseId: string; days: number }> = [];
  for (const e of expenses) {
    const unpaid = includeUnpaid && (e.status === "approved" || e.status === "submitted");
    if (e.status !== "paid" && !unpaid) continue;
    if (cents(e.amount) !== -c) continue;
    const date = unpaid ? e.expense_date : (e.paid_date ?? e.expense_date);
    if (!date) continue;
    const diff = daysBetween(date, row.date);
    const near = unpaid ? diff >= -UNPAID_WINDOW.before && diff <= UNPAID_WINDOW.after : Math.abs(diff) <= windowDays;
    if (near) out.push({ expenseId: e.id, days: Math.abs(diff) });
  }
  return out.sort((x, y) => x.days - y.days || (x.expenseId < y.expenseId ? -1 : x.expenseId > y.expenseId ? 1 : 0));
}
