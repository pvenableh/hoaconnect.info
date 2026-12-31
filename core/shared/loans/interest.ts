/**
 * Interest, due dates and the split of a payment (docs/plan-loan-tracking.md
 * §4.3, §5.3). Whole cents, rounded once per period. The payment is always the
 * lender's figure as typed; only the interest in it is worked out.
 */
import { addDays, addMonths, daysBetween, monthOf } from "./days";
import { owedOn } from "./owed";
import type { DayCount, LoanBalanceFacts, LoanTerms, Movement, ScheduleLine } from "./types";

/** How far a figure may be from the worked-out one and still be the same: a dollar. */
export const PAYMENT_TOLERANCE = 100;
/** How far from a due date a bank row may be and still be that payment. */
export const DUE_WINDOW_DAYS = 15;

/** A twelfth of the yearly rate on one balance. */
export const monthlyInterest = (balance: number, rate: number) => Math.round((balance * rate) / 1200);

/**
 * The interest for the days from `from` up to, not including, `to`.
 * `balanceOn` gives what is owed at the end of a day. By `month` the period is
 * one month, on what was owed the day before it ends.
 */
export function interestFor(input: { from: string; to: string; rate: number; dayCount: DayCount; balanceOn: (day: string) => number }): number {
  const { from, to, rate, dayCount, balanceOn } = input;
  if (dayCount === "month") return monthlyInterest(balanceOn(addDays(to, -1)), rate);
  const year = dayCount === "actual_360" ? 360 : 365;
  let balanceDays = 0;
  for (let i = 0, n = daysBetween(from, to); i < n; i++) balanceDays += balanceOn(addDays(from, i));
  return Math.round((balanceDays * rate) / 100 / year);
}

/** The level payment that clears `balance` over `months`, counting a twelfth a month. */
export function levelPayment(balance: number, rate: number, months: number): number | null {
  if (balance <= 0 || months <= 0 || rate < 0) return null;
  const r = rate / 1200;
  return Math.round(r === 0 ? balance / months : (balance * r) / (1 - (1 + r) ** -months));
}

/**
 * The terms a payment due that day is made under: the latest that have begun
 * and whose first payment has come. Terms that start Jan 1 with a first payment
 * of Feb 1 leave the Jan 1 payment to the ones before.
 */
export function termsForDue(terms: readonly LoanTerms[], due: string): LoanTerms | null {
  let found: LoanTerms | null = null;
  for (const t of terms) {
    if (t.from > due || (t.firstDue && t.firstDue > due)) continue;
    if (!found || t.from >= found.from) found = t;
  }
  return found;
}

/** The first due date on or after `day`; null with no first date, or past the last. */
export function dueOnOrAfter(terms: readonly LoanTerms[], day: string): { due: string; terms: LoanTerms } | null {
  const dated = terms.filter((t) => t.firstDue && t.pays !== "none");
  let best: { due: string; terms: LoanTerms } | null = null;
  for (const t of dated) {
    const first = t.firstDue!;
    const dom = Number(first.slice(8));
    const [fy, fm] = first.split("-").map(Number) as [number, number];
    const [y, m] = day.split("-").map(Number) as [number, number];
    const months = Math.max(0, (y - fy) * 12 + (m - fm));
    let due = addMonths(first, months, dom);
    if (due < day) due = addMonths(first, months + 1, dom);
    if ((t.lastDue && due > t.lastDue) || termsForDue(terms, due) !== t) continue;
    if (!best || due < best.due) best = { due, terms: t };
  }
  return best;
}

/** The due date a payment made on `day` is for: the nearest within the window. */
export function dueNear(terms: readonly LoanTerms[], day: string): { due: string; terms: LoanTerms } | null {
  let best: { due: string; terms: LoanTerms } | null = null;
  let from = addDays(day, -DUE_WINDOW_DAYS);
  for (;;) {
    const next = dueOnOrAfter(terms, from);
    if (!next || daysBetween(day, next.due) > DUE_WINDOW_DAYS) return best;
    if (!best || Math.abs(daysBetween(day, next.due)) < Math.abs(daysBetween(day, best.due))) best = next;
    from = addDays(next.due, 1);
  }
}

export const scheduleLineFor = (terms: LoanTerms, due: string): ScheduleLine | null =>
  terms.schedule?.find((l) => monthOf(l.due) === monthOf(due)) ?? null;

export type Split =
  | { split: true; due: string; interest: number; principal: number; source: "schedule" | "worked_out"; rate: number }
  /**
   * `not_known`: the terms or what was owed are missing. `odd_amount`: not the
   * expected payment, so it is offered as an early paydown or left.
   */
  | { split: false; reason: "not_known" | "odd_amount"; due: string | null };

/**
 * The parts of a payment of `amount` made on `date`. `movements` leave out the
 * payment itself and include every earlier one. The parts add to the amount.
 */
export function splitPayment(input: {
  date: string;
  amount: number;
  terms: readonly LoanTerms[];
  facts: LoanBalanceFacts;
  movements: readonly Movement[];
}): Split {
  const { date, amount, terms, facts, movements } = input;
  const near = dueNear(terms, date);
  if (!near) return { split: false, reason: "not_known", due: null };
  const { due, terms: t } = near;

  const line = scheduleLineFor(t, due);
  if (line && line.interest + line.principal === amount) {
    return { split: true, due, interest: line.interest, principal: line.principal, source: "schedule", rate: t.rate };
  }

  const before = addDays(date < due ? date : due, -1);
  const owed = owedOn(facts, movements, before).owed;
  if (owed == null || owed <= 0) return { split: false, reason: "not_known", due };
  const interest = interestFor({
    from: addMonths(due, -1, Number(t.firstDue!.slice(8))),
    to: due,
    rate: t.rate,
    dayCount: t.dayCount ?? "month",
    balanceOn: (day) => owedOn(facts, movements, day).owed ?? 0,
  });

  const worked = (i: number): Split => ({ split: true, due, interest: i, principal: amount - i, source: "worked_out", rate: t.rate });
  const odd: Split = { split: false, reason: "odd_amount", due };
  const close = (a: number, b: number) => Math.abs(a - b) <= PAYMENT_TOLERANCE;

  // The last payment takes what is left.
  const last = t.lastDue != null && due === t.lastDue;
  if (last && close(amount, owed + interest)) return amount >= owed ? worked(amount - owed) : odd;
  if (t.pays === "interest_only") return close(amount, interest) ? worked(amount) : odd;
  if (t.payment == null) return { split: false, reason: "not_known", due };
  if (amount !== t.payment || interest > amount || amount - interest > owed) return odd;
  return worked(interest);
}
