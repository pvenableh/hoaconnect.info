/**
 * A payment that covers many months (a three-year subscription, a year's
 * insurance). The payment stays whole on the day it left the bank in every
 * total, statement and report. The months it covers are used in two places
 * only: the sentence beside it on Finances and Budget, and the figures a new
 * budget starts from.
 *
 * Pure: no Directus, no clock. Months are "YYYY-MM"; money is cents inside.
 */
import { monthName } from "./month-totals";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Ten years: longer is a typing mistake. */
export const MAX_COVERED_MONTHS = 120;

export interface CoveredMonth {
  month: string;
  cents: number;
}

const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const at = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;

export const monthAfter = (month: string, by: number): string => at(index(month) + by);

/** Every month from `from` to `to`, both counted; empty when they are not two to 120 months in order. */
export function monthsFromTo(from: string | null | undefined, to: string | null | undefined): string[] {
  const [a, b] = [String(from ?? "").slice(0, 7), String(to ?? "").slice(0, 7)];
  if (!MONTH.test(a) || !MONTH.test(b)) return [];
  const n = index(b) - index(a) + 1;
  return n < 2 || n > MAX_COVERED_MONTHS ? [] : Array.from({ length: n }, (_, i) => at(index(a) + i));
}

/** `cents` split evenly over the months, the odd cents on the last. */
export function spreadCents(cents: number, months: readonly string[]): CoveredMonth[] {
  if (!months.length) return [];
  const each = Math.trunc(cents / months.length);
  return months.map((month, i) => ({ month, cents: i === months.length - 1 ? cents - each * (months.length - 1) : each }));
}

/** One payment and the months it covers. */
export interface CoveredPayment {
  /** The day it left the bank. */
  paidOn: string;
  category: string;
  /** Who was paid; null when the viewer may not be told, or nobody said. */
  name: string | null;
  months: readonly CoveredMonth[];
}

const sum = (list: readonly CoveredMonth[]) => list.reduce((s, m) => s + m.cents, 0);
const usd = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(cents / 100);

/** "$972 ÷ 36 months = $27 a month"; "about" when it does not divide to the cent. */
export function perMonthWords(cents: number, months: number): string {
  const each = Math.round(cents / months);
  return `${usd(cents)} ÷ ${months} months = ${each * months === cents ? "" : "about "}${usd(each)} a month`;
}

/**
 * The sentence for a year (its twelve months, in order), or null when the
 * payment has nothing to say in it. Every figure is the payment's own, so it
 * stays true whatever the board budgets.
 */
export function prepaidNote(p: CoveredPayment, year: readonly string[]): string | null {
  const [first, last] = [year[0]!, year.at(-1)!];
  const paid = p.paidOn.slice(0, 7);
  if (!p.months.length || paid > last) return null;
  const from = p.months[0]!.month;
  const to = p.months.at(-1)!.month;
  const math = `${perMonthWords(sum(p.months), p.months.length)}.`;
  if (paid >= first) {
    const later = sum(p.months.filter((m) => m.month > last));
    return `${usd(sum(p.months))}${p.name ? ` to ${p.name}` : ""} covers ${monthName(from)} to ${monthName(to)}. ${math}${later ? ` ${usd(later)} of it is for later years.` : ""}`;
  }
  const share = sum(p.months.filter((m) => m.month >= first && m.month <= last));
  return share ? `${usd(share)}${p.name ? ` for ${p.name}` : ""} is already paid, through ${monthName(to)}. ${math}` : null;
}

/**
 * Last year's spending by category with each payment for more than twelve
 * months replaced by one year's share (docs/spec-finance-dashboard.md §9): what a
 * budget for `year` starts from. Months of the year nothing covers yet are
 * filled at the newest payment's rate, so a renewal is planned for. A payment
 * for a year or less comes round again each year and is left as it was paid.
 * One that ended before the year, and was not paid last year, adds nothing.
 */
export function yearlyShares(
  byCategory: ReadonlyArray<{ category: string; total: number }>,
  payments: readonly CoveredPayment[],
  year: readonly string[],
): Array<{ category: string; total: number }> {
  const totals = new Map(byCategory.map((c) => [c.category, Math.round(c.total * 100)]));
  const add = (category: string, cents: number) => totals.set(category, (totals.get(category) ?? 0) + cents);
  const lastYear = [monthAfter(year[0]!, -12), monthAfter(year[0]!, -1)] as const;
  const groups = new Map<string, CoveredPayment[]>();
  payments.forEach((p, i) => {
    const paid = p.paidOn.slice(0, 7);
    if (p.months.length <= 12 || paid > lastYear[1]) return;
    const paidLastYear = paid >= lastYear[0];
    if (!paidLastYear && p.months.at(-1)!.month < year[0]!) return;
    if (paidLastYear) add(p.category, -sum(p.months));
    // The same vendor and category is one service and its renewals; with no name, each payment stands alone.
    const key = p.name ? `${p.category}:${p.name}` : `#${i}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  });
  for (const list of groups.values()) {
    const newest = list.reduce((a, b) => (b.months.at(-1)!.month > a.months.at(-1)!.month ? b : a));
    const rate = Math.round(sum(newest.months) / newest.months.length);
    add(newest.category, year.reduce((s, month) => {
      const covered = list.flatMap((p) => p.months.filter((m) => m.month === month));
      return s + (covered.length ? sum(covered) : rate);
    }, 0));
  }
  return [...totals].map(([category, cents]) => ({ category, total: cents / 100 }));
}
