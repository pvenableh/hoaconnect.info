/**
 * How a payment's processing fee is booked and refunded (docs/spec-payments-exact.md
 * §2). Pure, in integer cents.
 *
 * The owner's fee rides on top of the dues in the same charge. It is the
 * association's money to account for as a fee, never a payment toward a
 * charge: the webhook allocates `paymentIntent.amount − convenience fee`, so a
 * card payment leaves no credit line, and the transaction row keeps the gross.
 * A refund returns the fee last: allocations first, the fee once they are whole.
 */

const wholeCents = (v: unknown): number => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : 0;
};

export interface FeeSplit {
  /** What the allocations take: the intent's amount less the owner's fee. */
  allocCents: number;
  /** The fee the owner paid on top. */
  convenienceFeeCents: number;
  /** The fee the community bore. */
  absorbedFeeCents: number;
}

/** The split of one intent, from the metadata the server's quote wrote (pay-quote.ts). A fee larger than the payment cannot be: it is cut to it. */
export function splitIntentFee(amountCents: number, metadata: Record<string, unknown> | null | undefined): FeeSplit {
  const gross = Math.max(0, Math.round(amountCents));
  const convenienceFeeCents = Math.min(gross, wholeCents(metadata?.convenience_fee_cents));
  return {
    allocCents: gross - convenienceFeeCents,
    convenienceFeeCents,
    absorbedFeeCents: wholeCents(metadata?.absorbed_fee_cents),
  };
}

export interface RefundSplit {
  /** What this refund takes back off the allocations. */
  allocDeltaCents: number;
  /** Allocation money refunded to date (capped at what the allocations hold). */
  allocToDateCents: number;
  /** The fee returned to the owner to date. */
  feeToDateCents: number;
}

/**
 * Split a cumulative refund between the allocations and the fee, the fee last.
 * `refundedBeforeCents`/`refundedAfterCents` are Stripe's cumulative amounts
 * on the charge before and after this event.
 */
export function splitRefundForFee(input: {
  grossCents: number;
  feeCents: number;
  refundedBeforeCents: number;
  refundedAfterCents: number;
}): RefundSplit {
  const fee = Math.min(Math.max(0, input.feeCents), Math.max(0, input.grossCents));
  const allocTotal = Math.max(0, input.grossCents) - fee;
  const before = Math.min(Math.max(0, input.refundedBeforeCents), allocTotal);
  const after = Math.min(Math.max(0, input.refundedAfterCents), allocTotal);
  return {
    allocDeltaCents: Math.max(0, after - before),
    allocToDateCents: after,
    feeToDateCents: Math.max(0, Math.min(fee, input.refundedAfterCents - allocTotal)),
  };
}

/** "$253.00 (includes a $3.00 processing fee)": the receipt's way of saying it. */
export function feeNote(feeCents: number, usd: (dollars: number) => string): string {
  return feeCents > 0 ? ` (includes a ${usd(feeCents / 100)} processing fee)` : "";
}

/**
 * Stripe's own cost on a balance transaction, in cents: its `fee_details` of
 * type `stripe_fee` and `tax` (spec-payments-owner §3.1; spec-payments-desk
 * D-40). Not the whole `fee`: on a direct charge that includes the platform's
 * `application_fee`, which is not Stripe's cost. A balance transaction with no
 * `fee_details` falls back to `fee`.
 */
export function stripeCostOf(bt: { fee?: number | null; fee_details?: ReadonlyArray<{ type?: string | null; amount?: number | null }> | null }): number {
  if (!Array.isArray(bt.fee_details)) return Math.max(0, Math.round(Number(bt.fee) || 0));
  return bt.fee_details
    .filter((d) => d.type === "stripe_fee" || d.type === "tax")
    .reduce((s, d) => s + Math.round(Number(d.amount) || 0), 0);
}

/** Stripe's `available_on` is a UTC midnight: its calendar day, not the community's clock. */
export const utcDayOfUnix = (seconds: number | null | undefined): string | null => (seconds ? new Date(seconds * 1000).toISOString().slice(0, 10) : null);
