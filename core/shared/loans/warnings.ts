/**
 * What is worth a board's attention on a loan (docs/plan-loan-tracking.md §7),
 * worst first. Each says what was seen, from what day, and what to do. A fact
 * that is missing or old is "can't check", never fine. Pure; whole cents.
 * Owners are never given any of these.
 */
import { formatDay } from "../ledger/entries";
import { addDays, daysBetween } from "./days";
import { DUE_WINDOW_DAYS, dueOnOrAfter } from "./interest";
import type { LenderCheck } from "./lender-check";
import { outlook, type PaidOff, type Payment } from "./payoff";
import type { LoanTerms } from "./types";

/** Worst first. */
const RANK = ["deposit_short", "payment_not_seen", "not_enough", "paid_another_way", "lender_differs", "row_taken_back", "cant_check_deposit", "deposit_close", "payments_need_work", "changing"] as const;
export type WarningKind = (typeof RANK)[number];

export interface LoanWarning {
  kind: WarningKind;
  title: string;
  words: string;
}

const STALE_DAYS = 45;
const LATE_DAYS = 5;
const NEXT_DAYS = 7;
const AHEAD_DAYS = 60;

export interface WarningAccount {
  name: string;
  /** Cents; null with none. */
  balance: number | null;
  /** The day the balance is from. */
  asOf: string | null;
  /** The newest bank row's day. */
  lastRow: string | null;
}

export interface WarningInput {
  /** Entries whose bank row the bank no longer reports; cents. */
  takenBack?: ReadonlyArray<{ date: string; cents: number }>;
  today: string;
  lenderName: string | null;
  startDate: string | null;
  openingOwedOn: string | null;
  owed: number | null;
  payFrom: string | null;
  autopayRequired: boolean;
  drawUntil: string | null;
  depositRequired: number | null;
  depositAccounts: readonly string[];
  depositNote: string | null;
  rateIfBroken: string | null;
  terms: readonly LoanTerms[];
  accounts: ReadonlyMap<string, WarningAccount>;
  /** Payments recorded or labelled to this loan, with the account each left. */
  payments: ReadonlyArray<{ date: string; accountId: string | null }>;
  /** This lender's payments with no split yet. */
  waiting: ReadonlyArray<{ date: string; needsInterest: boolean }>;
  next: Payment | null;
  paidOffBy: PaidOff | null;
  check: (LenderCheck & { date: string; lenderOwed: number | null }) | null;
}

const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

/** The last due date on or before `day`, looking back two months. */
function lastDue(terms: readonly LoanTerms[], day: string): string | null {
  let found: string | null = null;
  for (let n = dueOnOrAfter(terms, addDays(day, -62)); n && n.due <= day; n = dueOnOrAfter(terms, addDays(n.due, 1))) found = n.due;
  return found;
}

export function loanWarnings(i: WarningInput): LoanWarning[] {
  const out: LoanWarning[] = [];
  const add = (kind: WarningKind, title: string, words: string) => out.push({ kind, title, words });
  const owing = i.owed == null || i.owed > 0;
  const accountName = (id: string | null) => (id ? (i.accounts.get(id)?.name ?? "another account") : "another account");
  const lender = i.lenderName ?? "the bank";
  const near = (date: string, due: string) => Math.abs(daysBetween(due, date)) <= DUE_WINDOW_DAYS;
  const after = (due: string) => (!i.startDate || due > i.startDate) && (!i.openingOwedOn || due > i.openingOwedOn);

  if (i.depositRequired != null && owing) {
    const chosen = i.depositAccounts.map((id) => i.accounts.get(id));
    const old = chosen.find((a) => !a || a.balance == null || !a.asOf || daysBetween(a.asOf, i.today) > STALE_DAYS);
    if (!chosen.length) add("cant_check_deposit", "Deposit not checked", "We can't check the deposit: no account is chosen for it.");
    else if (chosen.some((a) => !a) || old) {
      const why = !old ? "one of its accounts is no longer there" : old.balance == null || !old.asOf ? `${old.name} has no balance` : `${old.name} was last updated ${formatDay(old.asOf)}`;
      add("cant_check_deposit", "Deposit not checked", `We can't check the deposit: ${why}.`);
    } else {
      const sum = chosen.reduce((s, a) => s + a!.balance!, 0);
      const day = formatDay(chosen.map((a) => a!.asOf!).sort()[0]!);
      const average = /average/i.test(i.depositNote ?? "");
      const promised = `You promised to keep ${average ? "a monthly average of " : ""}${money(i.depositRequired)} at ${lender}. On ${day} there was ${money(sum)}`;
      const broken = i.rateIfBroken ? " Your rate can go up." : "";
      if (sum < i.depositRequired) {
        const short = money(i.depositRequired - sum);
        add("deposit_short", "Deposit below the promise", average ? `${promised}, ${short} less. One day does not show the average, so ask the bank for it.` : `${promised}, ${short} short.${broken}`);
      } else if (sum - i.depositRequired <= Math.floor(i.depositRequired / 10)) {
        add("deposit_close", "Deposit close to the promise", `On ${day} there was ${money(sum - i.depositRequired)} above what you promised to keep.`);
      }
    }
  }

  const pay = i.payFrom ? i.accounts.get(i.payFrom) : null;
  if (owing) {
    const due = lastDue(i.terms, addDays(i.today, -LATE_DAYS));
    const seen = due && [...i.payments, ...i.waiting].some((p) => near(p.date, due));
    if (due && after(due) && !seen && pay?.lastRow && pay.lastRow >= addDays(due, LATE_DAYS)) {
      add("payment_not_seen", "Payment not seen", `The ${formatDay(due)} payment has not been seen in the bank. Check that it was paid.`);
    }
    const ahead = i.next ? daysBetween(i.today, i.next.due) : null;
    if (ahead != null && ahead >= 0 && ahead <= NEXT_DAYS && i.next!.total != null && pay?.balance != null && pay.asOf && daysBetween(pay.asOf, i.today) <= STALE_DAYS && pay.balance < i.next!.total) {
      add("not_enough", "Not enough for the next payment", `The payment on ${formatDay(i.next!.due)} is ${money(i.next!.total)}. ${pay.name} had ${money(pay.balance)} on ${formatDay(pay.asOf)}.`);
    }
  }

  if (i.autopayRequired && i.payFrom) {
    const due = lastDue(i.terms, i.today);
    const theirs = due ? i.payments.filter((p) => near(p.date, due) && p.accountId) : [];
    if (due && theirs.length && theirs.every((p) => p.accountId !== i.payFrom)) {
      add("paid_another_way", "Paid from another account", `The ${formatDay(due)} payment came from ${accountName(theirs[0]!.accountId)}. The bank requires autopay from ${accountName(i.payFrom)}. Check that autopay is on.`);
    }
  }

  const c = i.check;
  if (c?.state === "differs" && c.lenderOwed != null) {
    add("lender_differs", "Does not match the lender", `On ${formatDay(c.date)} the lender says ${money(c.lenderOwed)}. Your records say ${money(c.lenderOwed + c.difference!)}. ${money(Math.abs(c.difference!))} apart.`);
  }

  if (i.waiting.length) {
    const needs = i.waiting.filter((w) => w.needsInterest).length;
    const rest = i.waiting.length - needs;
    const said = [
      needs ? `${needs === 1 ? "1 payment needs its" : `${needs} payments need their`} interest amount.` : "",
      rest ? `${rest === 1 ? "1 payment" : `${rest} payments`} to ${i.lenderName ?? "the lender"} ${rest === 1 ? "is" : "are"} not yet labelled to this loan.` : "",
    ].filter(Boolean).join(" ");
    add("payments_need_work", "Payments need work", said);
  }

  // Something is about to change.
  const soon = (day: string) => day > i.today && daysBetween(i.today, day) <= AHEAD_DAYS;
  const changing = (words: string) => add("changing", "Something is about to change", words);
  if (owing) {
    const current = [...i.terms].reverse().find((t) => t.from <= i.today) ?? null;
    const coming = i.terms.find((t) => soon(t.from));
    if (coming) {
      const before = outlook(i.terms.filter((t) => t.from <= i.today), i.owed, i.today).next?.total ?? null;
      const then = coming.pays === "equal" ? (coming.payment ?? null) : null;
      const day = formatDay(coming.from);
      if (before != null && then != null && before !== then) changing(`On ${day} the payment goes from about ${money(before)} to ${money(then)}.`);
      else if (current && current.rate !== coming.rate) changing(`On ${day} the rate goes from ${current.rate.toFixed(2)}% to ${coming.rate.toFixed(2)}%.`);
      else changing(`New terms begin on ${day}.`);
    } else if (current?.pays === "interest_only" && current.lastDue && soon(current.lastDue)) {
      changing(`Interest only ends on ${formatDay(current.lastDue)}. No terms after that are typed here.`);
    }
    if (i.paidOffBy?.lastPayment != null && soon(i.paidOffBy.date)) changing(`The last payment, on ${formatDay(i.paidOffBy.date)}, is about ${money(i.paidOffBy.lastPayment)}.`);
  }
  if (i.drawUntil && (i.drawUntil === i.today || soon(i.drawUntil))) changing(`The last day to draw is ${formatDay(i.drawUntil)}.`);

  for (const t of i.takenBack ?? []) {
    add("row_taken_back", "No longer at the bank", `The bank no longer shows the ${money(t.cents)} recorded on ${formatDay(t.date)}. It still counts here. If it did not happen, or the bank sent it again, undo it.`);
  }
  return out.sort((a, b) => RANK.indexOf(a.kind) - RANK.indexOf(b.kind));
}

/** The worst of several loans', for the one line on Finances. */
export function worstWarning<T extends { warnings: readonly LoanWarning[] }>(loans: readonly T[]): { loan: T; warning: LoanWarning } | null {
  let best: { loan: T; warning: LoanWarning } | null = null;
  for (const loan of loans) {
    const warning = loan.warnings[0];
    if (warning && (!best || RANK.indexOf(warning.kind) < RANK.indexOf(best.warning.kind))) best = { loan, warning };
  }
  return best;
}
