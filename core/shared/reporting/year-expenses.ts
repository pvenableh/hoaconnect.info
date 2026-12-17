/**
 * The Reports tab's "Income vs expenses" total for one fiscal year (pure):
 * the expenses the page has, plus the online payment fees the community
 * covered (spec-payout-clarity §6, D-4), each cut to the year's days. The
 * covered fees are the derived entries `/api/org/funds/report` returns
 * (`coveredFees`), never stored, so the card agrees with the figure above it.
 */
import { calendarDayOf } from "../calendar-day";

export interface YearExpenseRow {
  amount?: number | string | null;
  expense_date?: string | null;
  date_created?: string | null;
}

export interface YearFeeEntry {
  date: string;
  amount: number;
}

const toCents = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/** Dollars spent between `start` and `end` (YYYY-MM-DD, both inclusive). */
export function yearExpenseTotal(
  expenses: YearExpenseRow[],
  coveredFees: YearFeeEntry[],
  year: { start: string; end: string }
): number {
  const inYear = (day: string | null) => !!day && day >= year.start && day <= year.end;
  let cents = 0;
  for (const e of expenses) {
    const day = calendarDayOf(e.expense_date) || String(e.date_created ?? "").slice(0, 10);
    if (inYear(day)) cents += toCents(e.amount);
  }
  for (const f of coveredFees) {
    if (inYear(calendarDayOf(f.date) || String(f.date ?? "").slice(0, 10))) cents += toCents(f.amount);
  }
  return cents / 100;
}
