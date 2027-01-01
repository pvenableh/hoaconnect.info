/**
 * Months an account has no statement for, although it was open
 * (docs/spec-finance-dashboard.md §10). Past Years counts a month as having
 * records when any account does; here each account answers for itself.
 *
 *   between two statements   missing, unless the stored rows carry the first
 *                            one's closing balance to the next one's opening
 *   after the last one       missing, unless it closed at zero
 *   before the first one     missing, when it opened with money in it
 *
 * A month with rows of its own (a bank feed) is not missing at either end.
 * Pure: no Directus, no clock.
 */
import { shiftMonth } from "../finance/month-sources";
import { dayAfter, withOwnStart } from "./past-summary";

export interface StatementSpan {
  accountId: string;
  start: string;
  end: string;
  /** Null when the file gave none. */
  openingCents: number | null;
  closingCents: number | null;
}

const monthsFrom = (first: string, last: string): string[] => {
  const out: string[] = [];
  for (let m = first; m <= last; m = shiftMonth(m, 1)) out.push(m);
  return out;
};

/** The missing months ("YYYY-MM") of each account with statements, between `first` and `last`. Accounts with none missing are left out. */
export function missingStatementMonths(
  spans: readonly StatementSpan[],
  rows: ReadonlyArray<{ accountId: string | null; date: string; cents: number }>,
  first: string,
  last: string,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const accountId of new Set(spans.map((s) => s.accountId))) {
    const mine = withOwnStart(spans.filter((s) => s.accountId === accountId)).sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
    const own = rows.filter((r) => r.accountId === accountId);
    const active = new Set(own.map((r) => r.date.slice(0, 7)));
    const missing = new Set<string>();
    let at = mine[0]!;
    // Before the first statement.
    if (at.openingCents) for (const m of monthsFrom(first, shiftMonth(at.start.slice(0, 7), -1))) if (!active.has(m)) missing.add(m);
    for (const next of mine.slice(1)) {
      const from = dayAfter(at.end);
      if (next.start > from) {
        const inGap = own.filter((r) => r.date >= from && r.date < next.start);
        const meets = at.closingCents != null && next.openingCents != null ? at.closingCents + inGap.reduce((s, r) => s + r.cents, 0) === next.openingCents : null;
        const lastDay = new Date(Date.parse(`${next.start}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
        const gap = monthsFrom(from.slice(0, 7), lastDay.slice(0, 7));
        // With a balance unknown, only whole months with nothing in them count.
        const whole = gap.filter((m) => `${m}-01` >= from && `${shiftMonth(m, 1)}-01` <= next.start && !active.has(m));
        for (const m of meets === false ? gap : meets === null ? whole : []) missing.add(m);
      }
      if (next.end > at.end) at = next;
    }
    // After the last one.
    if (at.closingCents !== 0) for (const m of monthsFrom(shiftMonth(at.end.slice(0, 7), 1), last)) if (!active.has(m)) missing.add(m);
    const list = [...missing].filter((m) => m >= first && m <= last).sort();
    if (list.length) out.set(accountId, list);
  }
  return out;
}
