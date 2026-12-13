/**
 * A refund of an online payment, by line (package 4.4a,
 * docs/spec-payments-desk.md §6.4; D-29, D-30). Pure, in integer cents.
 *
 * A payment's lines are what it still holds on each charge (its allocations
 * less earlier refunds) and the credit it still holds. The ask names some of
 * them, each for at most what it still holds, plus a share of the owner's
 * processing fee: pro rata to the lines (`round(fee × lines ÷ held)`), the
 * whole fee left when every line is refunded in full (card rules, plan §12
 * R1). The fee alone may be refunded (D-16: a card fee charged on a debit
 * card). The webhook books the refund by the same lines, read back from the
 * refund's metadata (`refundMetadata` / `refundFromMetadata`).
 */

const cents = (v: unknown): number => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : 0;
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** Stripe refunds a card or bank payment for 180 days. */
export const REFUND_WINDOW_DAYS = 180;

export interface RefundLineAsk {
  /** The charge; null for the credit the payment still holds. */
  chargeId: string | null;
  cents: number;
}

export interface HeldLine {
  chargeId: string | null;
  fundId: string;
  heldCents: number;
}

/** What one payment still holds, line by line, from its allocation rows (any kind, refunds included). */
export function heldLines(rows: ReadonlyArray<{ kind?: unknown; amount: unknown; payment_request?: unknown; fund?: unknown }>): HeldLine[] {
  const by = new Map<string, HeldLine>();
  for (const r of rows) {
    const chargeId = idOf(r.payment_request);
    const key = chargeId ?? "credit";
    const cur = by.get(key) ?? { chargeId, fundId: String(idOf(r.fund) ?? ""), heldCents: 0 };
    cur.heldCents += cents(r.amount);
    // The fund a charge's money sits in is its booking's, not a refund row's.
    if (r.kind !== "refund" && idOf(r.fund)) cur.fundId = String(idOf(r.fund));
    by.set(key, cur);
  }
  return [...by.values()].filter((l) => l.heldCents > 0);
}

/** The fee a payment has given back so far: `fee_refunded` when set, else fee-last from what Stripe refunded. */
export function feeRefundedOf(tx: { amount?: unknown; net_amount?: unknown; convenience_fee?: unknown; fee_refunded?: unknown; status?: unknown }): number {
  if (tx.fee_refunded != null && tx.fee_refunded !== "") return Math.max(0, cents(tx.fee_refunded));
  const gross = cents(tx.amount);
  const fee = Math.min(Math.max(0, cents(tx.convenience_fee)), gross);
  const refunded = tx.net_amount != null && tx.net_amount !== "" ? Math.max(0, gross - cents(tx.net_amount)) : tx.status === "refunded" ? gross : 0;
  return Math.max(0, Math.min(fee, refunded - (gross - fee)));
}

/**
 * The fee's share of a refund of `linesCents` out of `heldCents` still held:
 * pro rata, rounded; all of the fee left when the lines take everything held.
 */
export function feeShare(feeLeftCents: number, linesCents: number, heldCents: number): number {
  const left = Math.max(0, Math.round(feeLeftCents));
  if (left === 0 || linesCents <= 0 || heldCents <= 0) return 0;
  if (linesCents >= heldCents) return left;
  return Math.min(left, Math.round((left * linesCents) / heldCents));
}

export interface RefundTx {
  id: string;
  status?: string | null;
  method?: string | null;
  stripe_payment_intent_id?: string | null;
  amount?: unknown;
  net_amount?: unknown;
  convenience_fee?: unknown;
  fee_refunded?: unknown;
  disputed?: string | null;
  date_created?: string | null;
  received_on?: string | null;
}

export type RefundRefusal = { status: number; reason: string; message: string };

export interface LineRefundPlan {
  lines: RefundLineAsk[];
  linesCents: number;
  feeCents: number;
  totalCents: number;
  /** The fee share the sheet suggests for these lines (`feeShare`). */
  suggestedFeeCents: number;
  /** Every line refunded in full, and the fee. */
  full: boolean;
}

/** Whether a payment can be refunded online at all, and why not. */
export function refundableRefusal(tx: RefundTx, now: Date): RefundRefusal | null {
  if (tx.method === "credit_memo") return { status: 422, reason: "credit_memo", message: "A credit isn't money that came in, so it can't be refunded." };
  const pi = String(tx.stripe_payment_intent_id ?? "");
  if (!pi.startsWith("pi_") || (tx.method != null && tx.method !== "online")) {
    return { status: 422, reason: "offline", message: "Only an online payment can be refunded here. Refund a check or cash payment by check." };
  }
  if (tx.status !== "succeeded") return { status: 422, reason: "status", message: tx.status === "refunded" ? "This payment is already refunded in full." : "Only a payment that went through can be refunded." };
  if (tx.disputed === "open" || tx.disputed === "lost") return { status: 409, reason: "disputed", message: "This payment is disputed. Stripe settles it; it can't be refunded meanwhile." };
  const made = Date.parse(String(tx.date_created ?? tx.received_on ?? ""));
  if (Number.isFinite(made) && now.getTime() - made > REFUND_WINDOW_DAYS * 86_400_000) {
    return { status: 422, reason: "too_old", message: "Stripe refunds a payment for 180 days. Refund it by check." };
  }
  return null;
}

/**
 * Check an ask against what the payment still holds (§6.4). Each line at most
 * what it holds after earlier refunds, no line twice, the fee at most what is
 * left of it, something to refund.
 */
export function planLineRefund(input: {
  tx: RefundTx;
  rows: ReadonlyArray<{ kind?: unknown; amount: unknown; payment_request?: unknown; fund?: unknown }>;
  lines: readonly RefundLineAsk[];
  feeCents: number;
  now: Date;
}): { plan: LineRefundPlan; refusal: null } | { plan: null; refusal: RefundRefusal } {
  const no = (status: number, reason: string, message: string) => ({ plan: null, refusal: { status, reason, message } }) as const;
  const r = refundableRefusal(input.tx, input.now);
  if (r) return { plan: null, refusal: r };
  const held = heldLines(input.rows);
  const heldBy = new Map(held.map((h) => [h.chargeId ?? "credit", h]));
  const seen = new Set<string>();
  const lines: RefundLineAsk[] = [];
  for (const l of input.lines) {
    const key = l.chargeId ?? "credit";
    if (seen.has(key)) return no(422, "line_twice", "A line is listed twice.");
    seen.add(key);
    if (!Number.isInteger(l.cents) || l.cents < 0) return no(422, "line_amount", "Each line's amount must be zero or more.");
    if (l.cents === 0) continue;
    const h = heldBy.get(key);
    if (!h) return no(422, "line_unknown", "This payment holds nothing on one of those lines.");
    if (l.cents > h.heldCents) return no(422, "line_over", `A line asks for more than it still holds (${usd(h.heldCents)}).`);
    lines.push({ chargeId: l.chargeId, cents: l.cents });
  }
  const linesCents = lines.reduce((s, l) => s + l.cents, 0);
  const heldCents = held.reduce((s, h) => s + h.heldCents, 0);
  const fee = Math.min(Math.max(0, cents(input.tx.convenience_fee)), cents(input.tx.amount));
  const feeLeft = Math.max(0, fee - feeRefundedOf(input.tx));
  if (!Number.isInteger(input.feeCents) || input.feeCents < 0) return no(422, "fee_amount", "The fee amount must be zero or more.");
  if (input.feeCents > feeLeft) return no(422, "fee_over", feeLeft ? `Only ${usd(feeLeft)} of the fee is left to refund.` : "No fee is left to refund.");
  const totalCents = linesCents + input.feeCents;
  if (totalCents <= 0) return no(422, "nothing", "Pick a line or the fee to refund.");
  // What Stripe still holds of the payment: never more than that.
  const net = input.tx.net_amount != null && input.tx.net_amount !== "" ? cents(input.tx.net_amount) : cents(input.tx.amount);
  if (totalCents > net) return no(422, "over_payment", `Only ${usd(net)} of this payment is left to refund.`);
  return {
    plan: {
      lines,
      linesCents,
      feeCents: input.feeCents,
      totalCents,
      suggestedFeeCents: feeShare(feeLeft, linesCents, heldCents),
      full: linesCents === heldCents && input.feeCents === feeLeft,
    },
    refusal: null,
  };
}

// ── Stripe metadata ─────────────────────────────────────────────────────────

/** Stripe keeps metadata values to 500 characters; lines go as `chargeId:cents` joined by commas (`credit` for held credit). */
export function encodeLines(lines: readonly RefundLineAsk[]): string {
  return lines.filter((l) => l.cents > 0).map((l) => `${l.chargeId ?? "credit"}:${l.cents}`).join(",");
}

export function decodeLines(raw: unknown): RefundLineAsk[] | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const out: RefundLineAsk[] = [];
  for (const part of raw.split(",")) {
    const at = part.lastIndexOf(":");
    if (at <= 0) return null;
    const id = part.slice(0, at).trim();
    const c = Number(part.slice(at + 1));
    if (!id || !Number.isInteger(c) || c < 0) return null;
    out.push({ chargeId: id === "credit" ? null : id, cents: c });
  }
  return out;
}

/** The refund's metadata: what the webhook books it by. */
export function refundMetadata(input: { approvalId: string; orgId: string; lines: readonly RefundLineAsk[]; feeCents: number }): Record<string, string> {
  return {
    approval_id: input.approvalId,
    organization_id: input.orgId,
    lines: encodeLines(input.lines),
    fee_cents: String(Math.max(0, Math.round(input.feeCents))),
    app: "hoaconnect",
  };
}

/** An in-app refund's lines and fee, from its metadata; null for a refund made in Stripe's dashboard. */
export function refundFromMetadata(md: Record<string, unknown> | null | undefined): { approvalId: string; lines: RefundLineAsk[]; feeCents: number } | null {
  if (!md || typeof md.approval_id !== "string" || !md.approval_id) return null;
  const lines = md.lines === "" ? [] : decodeLines(md.lines);
  const fee = Number(md.fee_cents ?? 0);
  if (!lines || !Number.isInteger(fee) || fee < 0) return null;
  return { approvalId: md.approval_id, lines, feeCents: fee };
}

/**
 * How a refund delta splits between the allocations and the fee. An in-app
 * refund says so (its lines and fee); a dashboard refund returns the fee last,
 * from what the payment has given back so far (`feeRefundedBefore`), so it
 * still agrees after a line refund moved the fee ahead of the lines.
 */
export function splitDelta(input: {
  grossCents: number;
  feeCents: number;
  /** Stripe's refunded amount before this delta. */
  refundedBeforeCents: number;
  feeRefundedBeforeCents: number;
  deltaCents: number;
  /** An in-app refund's own lines and fee. */
  asked?: { linesCents: number; feeCents: number } | null;
}): { allocCents: number; feeCents: number } {
  const fee = Math.min(Math.max(0, input.feeCents), Math.max(0, input.grossCents));
  const feeLeft = Math.max(0, fee - input.feeRefundedBeforeCents);
  const delta = Math.max(0, input.deltaCents);
  if (input.asked) {
    const feePart = Math.min(feeLeft, input.asked.feeCents, delta);
    return { allocCents: delta - feePart, feeCents: feePart };
  }
  const allocRefundedBefore = Math.max(0, input.refundedBeforeCents - input.feeRefundedBeforeCents);
  const allocHeld = Math.max(0, input.grossCents - fee - allocRefundedBefore);
  const allocCents = Math.min(delta, allocHeld);
  return { allocCents, feeCents: Math.min(feeLeft, delta - allocCents) };
}

function usd(c: number): string {
  return `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
