/**
 * Which feed row a payout could be (docs/spec-payments-desk.md §7.3). Pure.
 * Candidates only: a person confirms each match.
 *
 * An unmatched, posted inflow on the payout's bank account (any
 * `receives_payments` account when the account is unknown), the same amount to
 * the cent, dated from one business day before the arrival date to four after.
 * Business days are Monday to Friday; bank holidays are not counted.
 */
import { cents } from "../money/charge-corrections";
import { daysBetween, isOpenRow, refId, type FeedRow } from "./pairing";

export interface PayoutFacts {
  status?: string | null;
  /** Dollars. */
  amount: unknown;
  arrival_date?: string | null;
  bank_account?: unknown;
}

export const BEFORE_DAYS = 1;
export const AFTER_DAYS = 4;

/** `day` (YYYY-MM-DD) moved by `n` business days, earlier when negative. */
export function addBusinessDays(day: string, n: number): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  for (let left = Math.abs(n); left > 0; ) {
    d.setUTCDate(d.getUTCDate() + Math.sign(n));
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) left -= 1;
  }
  return d.toISOString().slice(0, 10);
}

/** The rows that could be this payout, the nearest the arrival date first. */
export function payoutCandidates<R extends FeedRow>(payout: PayoutFacts, rows: readonly R[], receivingAccounts: readonly string[]): R[] {
  const amount = cents(payout.amount);
  const arrival = String(payout.arrival_date ?? "").slice(0, 10);
  if (amount <= 0 || !arrival || payout.status === "failed" || payout.status === "canceled") return [];
  const account = refId(payout.bank_account as never);
  const from = addBusinessDays(arrival, -BEFORE_DAYS);
  const to = addBusinessDays(arrival, AFTER_DAYS);
  return rows
    .filter((r) => {
      const on = refId(r.account);
      const day = String(r.date).slice(0, 10);
      return isOpenRow(r) && cents(r.amount) === amount && day >= from && day <= to && !!on && (account ? on === account : receivingAccounts.includes(on));
    })
    .sort((a, b) => Math.abs(daysBetween(arrival, a.date)) - Math.abs(daysBetween(arrival, b.date)) || (a.id < b.id ? -1 : 1));
}
