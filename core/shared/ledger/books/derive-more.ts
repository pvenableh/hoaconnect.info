/**
 * The groups of events derived beyond the core pass (derive.ts), each from its own extra rows.
 * `deriveAll` runs the core pass, then each group, into one collector.
 *
 * Every group is a function `(base, rows) => void` that pushes entries with `base.guarded(rule, source, make)`
 * (a rule that throws is listed as a gap, never guessed), counts what it leaves with `base.skip(why)`, and
 * never reads anything but `base` and its own rows. Pure.
 */
import { deriveLedger, landedStoreOf, makeDeriveBase, type DeriveInput, type DeriveResult } from "./derive";
import { derivePayments, namedLaterDays, type PaymentRows } from "./derive-payments";
import { deriveBank, type BankRows } from "./derive-bank";
import { deriveOpening, type OpeningRows } from "./derive-opening";
import { deriveBankLoans, lenderPaidOf, type LoanRows } from "./derive-loans";

export interface MoreRows {
  /** Group A (derive-payments.ts): refunds, credit applied, disputes, payouts, unidentified money. */
  payments?: PaymentRows;
  /** Group B (derive-bank.ts): bank rows, loans, close-out. */
  bank?: BankRows;
  /** Group C (derive-opening.ts): the opening entry, waivers, plans, interest taken back. */
  opening?: OpeningRows;
  /** Group D (derive-loans.ts): bank loans. What they owed at the start goes in group C's opening entry. */
  loans?: LoanRows;
}

export function deriveAll(input: DeriveInput, more: MoreRows = {}): DeriveResult {
  const base = makeDeriveBase(input);
  // Before the core pass: G9 counts money named later (L23) from the day it was named.
  if (more.payments) for (const [tx, on] of namedLaterDays(base, more.payments)) base.namedLater.set(tx, on);
  if (more.loans) for (const id of lenderPaidOf(more.loans)) base.lenderPaid.add(id);
  deriveLedger(input, base);
  if (more.payments) derivePayments(base, more.payments);
  if (more.bank) deriveBank(base, more.bank);
  if (more.opening) deriveOpening(base, more.opening, more.loans);
  if (more.loans) deriveBankLoans(base, more.loans);
  return { entries: base.entries, gaps: base.gaps, skipped: base.skipped, landedStore: landedStoreOf(base) };
}
