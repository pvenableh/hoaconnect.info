/**
 * Posting rules for owners' money: L4, L5, L7 (with L8 inside them and G9 on
 * charges not yet due), G10 late Stripe fees, L6 deposits, L9 credit applied,
 * L10 payouts, L11 refunds, L12 returns, L13 disputes, L23 unidentified money,
 * L31 failed payouts and voided deposits, L32 allocation corrections, L36
 * payments edited or reversed by hand. docs/spec-fund-ledger.md §4. Package L.1.
 *
 * G5 (settled money only) is the caller's filter: pass only transactions that
 * are counted money under `isCountedMoney`.
 *
 * Pure: plain rows in, draft entries out.
 */
import {
  bankFund,
  bankLine,
  crossFund,
  fundOf,
  lateFeeKey,
  makeEntry,
  paymentRuleFor,
  receivingAccount,
  reversalKey,
  reverseEntry,
  sourceKey,
  type BankRef,
  type DraftEntry,
  type DraftLine,
  type LedgerContext,
  type PaymentMethod,
  type ReceivingAccount,
  type RuleId,
} from "./draft";
import { ownerCreditLine } from "./rules-charges";
import { assertValidEntry } from "./validate";

/** A `payment_allocations` row of kind `payment` or `credit`. Signed cents (correction rows may be negative). */
export interface OwnerAllocation {
  id?: string;
  kind: "payment" | "credit";
  fund: string | null;
  amount_cents: number;
  member: string;
  charge?: string | null;
  unit?: string | null;
  /** G9: false when the charge's L1 has not posted yet (paid ahead). */
  charge_due_posted?: boolean;
}

/**
 * Per allocation: Dr the receiving account, Cr `1100`/`2100` (G9, L8), and G3
 * when the receiving account sits in another fund's bank.
 */
function moneyInLines(receiving: ReceivingAccount, allocations: readonly OwnerAllocation[], ctx: LedgerContext): DraftLine[] {
  const lines: DraftLine[] = [];
  for (const a of allocations) {
    const fund = fundOf(a.fund, ctx);
    const cents = a.amount_cents;
    if (receiving.account === "1050" || receiving.account === "1060") {
      // G2: clearing accounts take the money's fund.
      lines.push({ account: receiving.account, fund, amount_cents: cents });
    } else {
      const home = bankFund(receiving.bank, ctx);
      lines.push(receiving.account === "1000" ? bankLine(receiving.bank, cents, ctx) : { account: "2110", fund: home, amount_cents: cents });
      lines.push(...crossFund(fund, home, cents));
    }
    lines.push(ownerCreditLine(a, fund, cents));
  }
  return lines;
}

/** The parts of a `payment_transactions` row a received payment reads. Cents. */
export interface ReceivedPayment {
  id: string;
  method: PaymentMethod;
  /** The day the payment succeeded / was received. */
  received_on: string;
  /** Owner-paid fee (`convenience_fee`), online only. */
  convenience_fee_cents?: number;
  /** Stripe's fee, online only. */
  stripe_fee_cents?: number;
  /** The platform's fee, online only. */
  platform_fee_cents?: number;
}

export interface ReceivedOptions {
  /** G4: the bank account a zelle/ach/wire/other payment landed in, resolved by the caller. */
  landedBank?: BankRef | null;
  /** G6 part, for a re-post after an edit (L36). */
  part?: string | number;
  /** Override the date (an edit's new entry is dated the edit day, L36). */
  date?: string;
}

function onlineFeeLines(tx: ReceivedPayment, ctx: LedgerContext): DraftLine[] {
  const op = ctx.operatingFund;
  const ownerFee = tx.convenience_fee_cents ?? 0;
  const kept = (tx.stripe_fee_cents ?? 0) + (tx.platform_fee_cents ?? 0);
  return [
    { account: "1060", fund: op, amount_cents: ownerFee },
    { account: "4150", fund: op, amount_cents: -ownerFee },
    { account: "5080", fund: op, amount_cents: kept },
    { account: "1060", fund: op, amount_cents: -kept },
  ];
}

/**
 * L4 / L5 / L7, with L8 (allocations of kind `credit` → Cr `2100`) and G9
 * (allocations on charges not yet due → Cr `2100` with the charge) inside.
 * Receiving account by G4; the rule id follows the method. One entry per
 * transaction, dated `received_on`. Online payments add the fee lines in
 * Operating (L4).
 */
export function postPaymentReceived(
  tx: ReceivedPayment,
  allocations: readonly OwnerAllocation[],
  ctx: LedgerContext,
  opts: ReceivedOptions = {},
): DraftEntry {
  const rule = paymentRuleFor(tx.method);
  const receiving = receivingAccount(tx.method, { landedBank: opts.landedBank });
  const lines = moneyInLines(receiving, allocations, ctx);
  if (tx.method === "online") lines.push(...onlineFeeLines(tx, ctx));
  return assertValidEntry(
    makeEntry(
      {
        rule,
        source_collection: "payment_transactions",
        source_id: tx.id,
        source_key: sourceKey(rule, "payment_transactions", tx.id, opts.part),
        entry_date: opts.date ?? tx.received_on,
      },
      lines,
    ),
  );
}

function assertMethodRule(tx: ReceivedPayment, rule: "L4" | "L5" | "L7"): void {
  if (paymentRuleFor(tx.method) !== rule) throw new Error(`A ${tx.method} payment posts by ${paymentRuleFor(tx.method)}, not ${rule}`);
}

/** L4 — an online payment settles (Stripe). Receiving `1060`; owner's fee Cr `4150`, Stripe's and the platform's Dr `5080`. */
export function postL4OnlinePayment(tx: ReceivedPayment, allocations: readonly OwnerAllocation[], ctx: LedgerContext, opts: ReceivedOptions = {}): DraftEntry {
  assertMethodRule(tx, "L4");
  return postPaymentReceived(tx, allocations, ctx, opts);
}

/** L5 — an offline payment is recorded (check, cash, money order). Receiving `1050`. */
export function postL5OfflinePayment(tx: ReceivedPayment, allocations: readonly OwnerAllocation[], ctx: LedgerContext, opts: ReceivedOptions = {}): DraftEntry {
  assertMethodRule(tx, "L5");
  return postPaymentReceived(tx, allocations, ctx, opts);
}

/** L7 — a payment lands straight in a bank (Zelle, ACH, wire, other). Receiving `1000` of `opts.landedBank`; G3. */
export function postL7BankPayment(tx: ReceivedPayment, allocations: readonly OwnerAllocation[], ctx: LedgerContext, opts: ReceivedOptions = {}): DraftEntry {
  assertMethodRule(tx, "L7");
  return postPaymentReceived(tx, allocations, ctx, opts);
}

/**
 * L8 — money paid ahead. Not an entry of its own: part of L4, L5 or L7 (an
 * allocation of kind `credit` credits `2100` with the member). Same as
 * `postPaymentReceived`.
 */
export const postL8PaidAhead = postPaymentReceived;

/**
 * G10 — Stripe's fee learned after L4 posted: Dr `5080`, Cr `1060` for the
 * difference (negative reverses), in Operating, dated the payment's date
 * (G8 applies), key `L4fee:<transaction id>:<n>`.
 */
export function postG10LateStripeFee(tx: { id: string; received_on: string }, differenceCents: number, n: number, ctx: LedgerContext): DraftEntry | null {
  if (!differenceCents) return null;
  const op = ctx.operatingFund;
  return assertValidEntry(
    makeEntry(
      {
        rule: "L4",
        source_collection: "payment_transactions",
        source_id: tx.id,
        source_key: lateFeeKey(tx.id, n),
        entry_date: tx.received_on,
      },
      [
        { account: "5080", fund: op, amount_cents: differenceCents },
        { account: "1060", fund: op, amount_cents: -differenceCents },
      ],
    ),
  );
}

/** One fund's share of a deposit or payout. Cents, positive. */
export interface FundShare {
  fund: string | null;
  amount_cents: number;
}

function clearingToBankLines(clearing: "1050" | "1060", bank: BankRef, shares: readonly FundShare[], ctx: LedgerContext): DraftLine[] {
  const home = bankFund(bank, ctx);
  const lines: DraftLine[] = [];
  for (const s of shares) {
    const fund = fundOf(s.fund, ctx);
    lines.push(bankLine(bank, s.amount_cents, ctx));
    lines.push({ account: clearing, fund, amount_cents: -s.amount_cents });
    lines.push(...crossFund(fund, home, s.amount_cents));
  }
  return lines;
}

/**
 * L6 — a deposit is taken to the bank (`payment_deposits` closed with a bank
 * account). Dated the day it closed. Dr `1000` the deposit's bank (its fund),
 * Cr `1050` per fund of the payments in it; G3. A changed bank account after
 * posting: `reverseEntry` then this with `part`.
 */
export function postL6Deposit(
  deposit: { id: string; closed_on: string; bank: BankRef },
  shares: readonly FundShare[],
  ctx: LedgerContext,
  opts: { part?: string | number } = {},
): DraftEntry {
  return assertValidEntry(
    makeEntry(
      {
        rule: "L6",
        source_collection: "payment_deposits",
        source_id: deposit.id,
        source_key: sourceKey("L6", "payment_deposits", deposit.id, opts.part),
        entry_date: deposit.closed_on,
      },
      clearingToBankLines("1050", deposit.bank, shares, ctx),
    ),
  );
}

/**
 * L10 — a Stripe payout reaches the bank. Dated Stripe's arrival date. Dr
 * `1000` the payout account's bank (its fund), Cr `1060` per fund for that
 * fund's share; G3. A routed payout posts one entry per payout.
 */
export function postL10Payout(payout: { id: string; arrival_date: string; bank: BankRef }, shares: readonly FundShare[], ctx: LedgerContext): DraftEntry {
  return assertValidEntry(
    makeEntry(
      {
        rule: "L10",
        source_collection: "stripe_payouts",
        source_id: payout.id,
        source_key: sourceKey("L10", "stripe_payouts", payout.id),
        entry_date: payout.arrival_date,
      },
      clearingToBankLines("1060", payout.bank, shares, ctx),
    ),
  );
}

/** One charge a credit application pays (L9). Cents, positive. */
export interface CreditAppliedPart {
  charge: string;
  fund: string | null;
  unit?: string | null;
  amount_cents: number;
  /** G9: false when the charge's L1 has not posted yet. */
  charge_due_posted?: boolean;
}

/**
 * L9 — credit held is put on charges (`credit_applied` allocations of one
 * application). Dated the allocation date. Dr `2100` (Operating, member), Cr
 * `1100` per charge in the charge's fund (Cr `2100` with the charge when it is
 * not yet due, G9); G3 for a charge outside Operating (the cash sits in
 * Operating's bank).
 */
export function postL9CreditApplied(
  application: { id: string; applied_on: string; member: string },
  parts: readonly CreditAppliedPart[],
  ctx: LedgerContext,
): DraftEntry {
  const op = ctx.operatingFund;
  const total = parts.reduce((s, p) => s + p.amount_cents, 0);
  const lines: DraftLine[] = [{ account: "2100", fund: op, amount_cents: total, member: application.member }];
  for (const p of parts) {
    const fund = fundOf(p.fund, ctx);
    lines.push(ownerCreditLine({ kind: "payment", member: application.member, ...p }, fund, p.amount_cents));
    lines.push(...crossFund(fund, op, p.amount_cents));
  }
  return assertValidEntry(
    makeEntry(
      {
        rule: "L9",
        source_collection: "payment_allocations",
        source_id: application.id,
        source_key: sourceKey("L9", "payment_allocations", application.id),
        entry_date: application.applied_on,
      },
      lines,
    ),
  );
}

/** A refund allocation (L11), by what it refunds. Cents, positive (the money going back). */
export interface RefundPart {
  /** What the refunded allocation was. */
  refunded_kind: "payment" | "credit";
  fund: string | null;
  amount_cents: number;
  member: string;
  charge?: string | null;
  unit?: string | null;
  /** False when the refunded payment sat on a charge not yet due (G9). */
  charge_due_posted?: boolean;
}

/**
 * L11 — a refund. Dated the refund's date. Per refund allocation: Dr `1100`
 * (the charge opens again) or Dr `2100` (it was credit), Cr the paying
 * account: `1060` for Stripe, the `1000` it was paid from for a check or bank
 * transfer (G3). The owner's fee back: Dr `4150`, Cr `1060`. A platform fee
 * Stripe returns: Dr `1060`, Cr `5080`.
 */
export function postL11Refund(
  refund: { source_collection?: string; id: string; refunded_on: string },
  paidFrom: { account: "1060" } | { account: "1000"; bank: BankRef },
  parts: readonly RefundPart[],
  fees: { owner_fee_refunded_cents?: number; platform_fee_returned_cents?: number },
  ctx: LedgerContext,
): DraftEntry {
  const lines: DraftLine[] = [];
  for (const p of parts) {
    const fund = fundOf(p.fund, ctx);
    if (p.refunded_kind === "credit") {
      lines.push({ account: "2100", fund, amount_cents: p.amount_cents, member: p.member });
    } else {
      // SPEC GAP: L11 says Dr 1100 for a refunded payment allocation; it does not say what a refund of a
      // payment on a charge not yet due (G9, held in 2100 with the charge) debits. Refused until the spec says.
      if (p.charge_due_posted === false) throw new Error("SPEC GAP: refund of a payment on a charge not yet due (L11 × G9)");
      if (!p.charge) throw new Error("A refunded payment allocation needs its charge");
      lines.push({ account: "1100", fund, amount_cents: p.amount_cents, charge: p.charge, member: p.member, unit: p.unit ?? null });
    }
    if (paidFrom.account === "1060") {
      lines.push({ account: "1060", fund, amount_cents: -p.amount_cents });
    } else {
      lines.push(bankLine(paidFrom.bank, -p.amount_cents, ctx));
      lines.push(...crossFund(fund, bankFund(paidFrom.bank, ctx), -p.amount_cents));
    }
  }
  const op = ctx.operatingFund;
  const ownerFee = fees.owner_fee_refunded_cents ?? 0;
  const platform = fees.platform_fee_returned_cents ?? 0;
  lines.push(
    { account: "4150", fund: op, amount_cents: ownerFee },
    { account: "1060", fund: op, amount_cents: -ownerFee },
    { account: "1060", fund: op, amount_cents: platform },
    { account: "5080", fund: op, amount_cents: -platform },
  );
  const collection = refund.source_collection ?? "payment_allocations";
  return assertValidEntry(
    makeEntry(
      {
        rule: "L11",
        source_collection: collection,
        source_id: refund.id,
        source_key: sourceKey("L11", collection, refund.id),
        entry_date: refund.refunded_on,
      },
      lines,
    ),
  );
}

/** Where a payment's clearing money went on to: the deposit (1050) or payout (1060) it was in. */
export interface ClearedShare {
  clearing: "1050" | "1060";
  bank: BankRef;
}

/**
 * The reversal of a payment's entry (G7), plus, when the money had gone on to
 * a bank in a deposit or payout, that deposit's or payout's share for this
 * payment taken back off the bank (the L6/L10 lines for this payment's
 * clearing amounts, negated). One entry, kind `reversal`.
 */
function reversePaymentWithShare(
  rule: RuleId,
  payment: DraftEntry,
  date: string,
  n: number,
  ctx: LedgerContext,
  share?: ClearedShare | null,
): DraftEntry {
  const base = reverseEntry(payment, date, n, { rule });
  const lines = [...base.lines];
  if (share) {
    const byFund = new Map<string, number>();
    for (const l of payment.lines) {
      if (l.account === share.clearing) byFund.set(l.fund, (byFund.get(l.fund) ?? 0) + l.amount_cents);
    }
    const shares = [...byFund].map(([fund, amount_cents]) => ({ fund, amount_cents }));
    lines.push(...clearingToBankLines(share.clearing, share.bank, shares, ctx).map((l) => ({ ...l, amount_cents: -l.amount_cents })));
  }
  return assertValidEntry(
    makeEntry(
      {
        rule,
        kind: "reversal",
        source_collection: payment.source_collection,
        source_id: payment.source_id,
        source_key: reversalKey(payment.source_key, n),
        entry_date: date,
        reverses_key: payment.source_key,
      },
      lines,
    ),
  );
}

/**
 * L12 — a payment comes back (bounced check, returned ACH). The reversal of
 * the payment's entry dated the return day; for a deposited check also the
 * deposit's share off the bank (`deposited`). The return fee is L26, or a
 * `5080` line from Stripe's balance (G10-style), not here.
 */
export function postL12Returned(
  paymentEntry: DraftEntry,
  returnedOn: string,
  n: number,
  ctx: LedgerContext,
  deposited?: { bank: BankRef } | null,
): DraftEntry {
  return reversePaymentWithShare("L12", paymentEntry, returnedOn, n, ctx, deposited ? { clearing: "1050", bank: deposited.bank } : null);
}

/**
 * L36 — a recorded payment reversed by hand. The reversal of its L4/L5/L7 and
 * of any L6 or L10 share already posted for it (`share`), dated the reversal day.
 */
export function postL36Reverse(paymentEntry: DraftEntry, reversedOn: string, n: number, ctx: LedgerContext, share?: ClearedShare | null): DraftEntry {
  return reversePaymentWithShare("L36", paymentEntry, reversedOn, n, ctx, share);
}

/**
 * L36 — a recorded payment edited (amount, date, method, landed account or
 * member): the reversal and a new entry with the new facts, dated the edit
 * day. An edit to a note or reference posts nothing (don't call this).
 */
export function postL36Edit(
  paymentEntry: DraftEntry,
  edited: ReceivedPayment,
  allocations: readonly OwnerAllocation[],
  editedOn: string,
  n: number,
  ctx: LedgerContext,
  opts: { landedBank?: BankRef | null; share?: ClearedShare | null } = {},
): DraftEntry[] {
  const reversal = postL36Reverse(paymentEntry, editedOn, n, ctx, opts.share);
  const fresh = postPaymentReceived(edited, allocations, ctx, { landedBank: opts.landedBank, date: editedOn, part: `edit${n}` });
  return [reversal, assertValidEntry({ ...fresh, rule: "L36", source_key: sourceKey("L36", "payment_transactions", edited.id, n) })];
}

/** One allocation's fund and amount under dispute (L13). Cents, positive. */
export interface DisputedPart {
  fund: string | null;
  amount_cents: number;
}

function disputeEntry(txId: string, stage: string, date: string, lines: DraftLine[]): DraftEntry {
  return assertValidEntry(
    makeEntry(
      {
        rule: "L13",
        source_collection: "payment_transactions",
        source_id: txId,
        source_key: sourceKey("L13", "payment_transactions", txId, stage),
        entry_date: date,
      },
      lines,
    ),
  );
}

/** L13 opened — Stripe takes the amount and its fee: Dr `1150` per allocation fund, Dr `5080` the fee (Operating), Cr `1060`. */
export function postL13DisputeOpened(
  tx: { id: string },
  openedOn: string,
  parts: readonly DisputedPart[],
  disputeFeeCents: number,
  ctx: LedgerContext,
): DraftEntry {
  const op = ctx.operatingFund;
  const lines: DraftLine[] = [];
  for (const p of parts) {
    const fund = fundOf(p.fund, ctx);
    lines.push({ account: "1150", fund, amount_cents: p.amount_cents }, { account: "1060", fund, amount_cents: -p.amount_cents });
  }
  lines.push({ account: "5080", fund: op, amount_cents: disputeFeeCents }, { account: "1060", fund: op, amount_cents: -disputeFeeCents });
  return disputeEntry(tx.id, "opened", openedOn, lines);
}

/** L13 won — Dr `1060`, Cr `1150` per fund; the fee back (Dr `1060`, Cr `5080`) if Stripe returns it. */
export function postL13DisputeWon(
  tx: { id: string },
  wonOn: string,
  parts: readonly DisputedPart[],
  feeReturnedCents: number,
  ctx: LedgerContext,
): DraftEntry {
  const op = ctx.operatingFund;
  const lines: DraftLine[] = [];
  for (const p of parts) {
    const fund = fundOf(p.fund, ctx);
    lines.push({ account: "1060", fund, amount_cents: p.amount_cents }, { account: "1150", fund, amount_cents: -p.amount_cents });
  }
  lines.push({ account: "1060", fund: op, amount_cents: feeReturnedCents }, { account: "5080", fund: op, amount_cents: -feeReturnedCents });
  return disputeEntry(tx.id, "won", wonOn, lines);
}

/** L13 lost — Dr `1100` (the charges open again), Cr `1150`, per allocation. */
export function postL13DisputeLost(tx: { id: string }, lostOn: string, allocations: readonly OwnerAllocation[], ctx: LedgerContext): DraftEntry {
  const lines: DraftLine[] = [];
  for (const a of allocations) {
    // SPEC GAP: L13 "Lost: Dr 1100 (the charges open again)" names only charges; what a lost dispute debits for an
    // allocation of kind `credit` (held in 2100), or a payment on a charge not yet due (G9), is not written.
    if (a.kind !== "payment" || a.charge_due_posted === false) throw new Error("SPEC GAP: lost dispute of credit or paid-ahead money (L13)");
    const fund = fundOf(a.fund, ctx);
    if (!a.charge) throw new Error("A payment allocation needs its charge");
    lines.push(
      { account: "1100", fund, amount_cents: a.amount_cents, charge: a.charge, member: a.member, unit: a.unit ?? null },
      { account: "1150", fund, amount_cents: -a.amount_cents },
    );
  }
  return disputeEntry(tx.id, "lost", lostOn, lines);
}

/**
 * L23 — unidentified money arrives (a transaction with `unidentified` true and
 * no member). Dated the bank row's date. Dr `1000`, Cr `2110`, in the
 * account's fund.
 */
export function postL23Unidentified(tx: { id: string; date: string }, bank: BankRef, cents: number, ctx: LedgerContext): DraftEntry {
  return assertValidEntry(
    makeEntry(
      {
        rule: "L23",
        source_collection: "payment_transactions",
        source_id: tx.id,
        source_key: sourceKey("L23", "payment_transactions", tx.id),
        entry_date: tx.date,
      },
      [bankLine(bank, cents, ctx), { account: "2110", fund: bankFund(bank, ctx), amount_cents: -cents }],
    ),
  );
}

/**
 * L23 — unidentified money is named: its payment posts as L7 with receiving
 * account `2110` (of the bank's fund) instead of `1000`, dated the day it is
 * named; G3 across funds.
 */
export function postL23Named(
  tx: { id: string; named_on: string },
  bank: BankRef,
  allocations: readonly OwnerAllocation[],
  ctx: LedgerContext,
): DraftEntry {
  const receiving = receivingAccount("other", { unidentifiedBank: bank });
  return assertValidEntry(
    makeEntry(
      {
        rule: "L23",
        source_collection: "payment_transactions",
        source_id: tx.id,
        source_key: sourceKey("L23", "payment_transactions", tx.id, "named"),
        entry_date: tx.named_on,
      },
      moneyInLines(receiving, allocations, ctx),
    ),
  );
}

/** L23 — unidentified money returned to the sender: Dr `2110`, Cr `1000`, in the account's fund. */
export function postL23Returned(tx: { id: string; returned_on: string }, bank: BankRef, cents: number, ctx: LedgerContext): DraftEntry {
  return assertValidEntry(
    makeEntry(
      {
        rule: "L23",
        source_collection: "payment_transactions",
        source_id: tx.id,
        source_key: sourceKey("L23", "payment_transactions", tx.id, "returned"),
        entry_date: tx.returned_on,
      },
      [{ account: "2110", fund: bankFund(bank, ctx), amount_cents: cents }, bankLine(bank, -cents, ctx)],
    ),
  );
}

/** L31 — a payout fails or a deposit is voided: the reversal of its L10 or L6 (G7), dated that day. */
export function postL31Undo(payoutOrDeposit: DraftEntry, date: string, n = 1): DraftEntry {
  if (payoutOrDeposit.rule !== "L6" && payoutOrDeposit.rule !== "L10") throw new Error(`L31 reverses an L6 or L10 entry, not ${payoutOrDeposit.rule}`);
  return assertValidEntry(reverseEntry(payoutOrDeposit, date, n, { rule: "L31" }));
}

/**
 * L32 — a payment's allocations are corrected with append-only rows (a
 * negative row off one charge or fund, a positive row onto another). Each row
 * posts by its kind's rule, with the original payment's receiving account,
 * dated the correction day. One entry for one correction.
 */
export function postL32Correction(
  correction: { id: string; corrected_on: string },
  original: { method: PaymentMethod; landedBank?: BankRef | null; unidentifiedBank?: BankRef | null },
  rows: readonly OwnerAllocation[],
  ctx: LedgerContext,
): DraftEntry {
  const receiving = receivingAccount(original.method, { landedBank: original.landedBank, unidentifiedBank: original.unidentifiedBank });
  return assertValidEntry(
    makeEntry(
      {
        rule: "L32",
        source_collection: "payment_allocations",
        source_id: correction.id,
        source_key: sourceKey("L32", "payment_allocations", correction.id),
        entry_date: correction.corrected_on,
      },
      moneyInLines(receiving, rows, ctx),
    ),
  );
}
