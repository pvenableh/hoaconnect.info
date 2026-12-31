/**
 * The next payment, when the loan is paid off and the interest left
 * (docs/plan-loan-tracking.md §5.3). Without the facts each is null.
 */
import { addDays, addMonths } from "./days";
import { PAYMENT_TOLERANCE, dueOnOrAfter, interestFor, scheduleLineFor } from "./interest";
import type { LoanTerms } from "./types";

export interface Payment {
  due: string;
  /** Null when it cannot be worked out. */
  total: number | null;
  interest: number | null;
  principal: number | null;
}

export interface PaidOff {
  date: string;
  /** Set when the last payment differs from the regular one by more than a dollar. */
  lastPayment: number | null;
}

export interface Outlook {
  next: Payment | null;
  paidOffBy: PaidOff | null;
  interestLeft: number | null;
  /** The payments from `asOf` to the end, when the end is known. */
  payments: Payment[];
}

/** More than any loan here runs: stops terms that never clear. */
const MAX_MONTHS = 600;

/**
 * What comes after `asOf`, taking `owed` as what is owed on it and no further
 * draws or early payments.
 */
export function outlook(terms: readonly LoanTerms[], owed: number | null, asOf: string): Outlook {
  const none: Outlook = { next: null, paidOffBy: null, interestLeft: null, payments: [] };
  if (owed != null && owed <= 0) return none;

  if (owed == null) {
    const n = dueOnOrAfter(terms, asOf);
    if (!n) return none;
    const line = scheduleLineFor(n.terms, n.due);
    const total = line ? line.interest + line.principal : n.terms.pays === "equal" ? (n.terms.payment ?? null) : null;
    return { ...none, next: { due: n.due, total, interest: line?.interest ?? null, principal: line?.principal ?? null } };
  }

  let balance = owed;
  let day = asOf;
  let regular: number | null = null;
  let next: Payment | null = null;
  const payments: Payment[] = [];
  for (let i = 0; i < MAX_MONTHS && balance > 0; i++) {
    const n = dueOnOrAfter(terms, day);
    if (!n) break;
    const { due, terms: t } = n;
    const line = scheduleLineFor(t, due);
    const interest =
      line?.interest ??
      interestFor({ from: addMonths(due, -1, Number(t.firstDue!.slice(8))), to: due, rate: t.rate, dayCount: t.dayCount ?? "month", balanceOn: () => balance });

    // Interest only with a last date but nothing after it says nothing about
    // how the principal is repaid, unless the lender named a last payment.
    const last = t.lastDue === due && !dueOnOrAfter(terms, addDays(due, 1)) && (t.pays === "equal" || t.finalPayment != null);
    const known = line ? line.principal : t.pays === "interest_only" ? 0 : t.payment != null ? Math.max(0, t.payment - interest) : null;
    if (known == null) {
      next ??= { due, total: null, interest, principal: null };
      break;
    }
    const principal = last || known > balance ? balance : known;
    const payment = { due, interest, principal, total: interest + principal };
    next ??= payment;
    payments.push(payment);
    if (principal < balance) regular = payment.total;
    balance -= principal;
    day = addDays(due, 1);
  }

  if (balance > 0) return { ...none, next };
  const end = payments[payments.length - 1]!;
  const lastPayment = regular != null && Math.abs(end.total! - regular) > PAYMENT_TOLERANCE ? end.total : null;
  return { next, paidOffBy: { date: end.due, lastPayment }, interestLeft: payments.reduce((s, p) => s + p.interest!, 0), payments };
}
