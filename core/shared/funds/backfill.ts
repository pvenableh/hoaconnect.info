/**
 * Allocation rows for a payment booked before `payment_allocations` existed
 * (review of claude/funds-ar-b51a1f, findings 1-3). Pure, in integer cents.
 *
 * Such a payment already moved its charges (the old webhook and record route
 * added to `amount_paid`), so the backfill writes rows only and never moves a
 * charge. Each charge it names takes, in the community's apply order
 * (allocate.ts `allocatePayment`), at most what the charge shows paid that no
 * allocation row carries yet (its capacity); the rest is the member's credit
 * in Operating, as a new payment's would be.
 *
 * A refunded payment (status `refunded`, or a net below its amount) gets its
 * reversal too: the part still held is split across the charges, the refunded
 * part sits in credit, and one `refund` line takes it back off the credit. The
 * old unwind already reopened the charges by that much, which is why the
 * refunded part is not offered to them. Its `refund_ref` is the Stripe charge
 * and the refunded-to-date amount (`<charge>:<cents>`), as the webhook writes
 * it, so a later refund of the same charge is capped against it.
 *
 * Every row carries the dedupe key a live booking of the same transaction
 * would (dedupe.ts), so a second run, or a live booking racing it, is refused
 * by the unique key instead of booking the payment twice.
 */
import { allocatePayment, reverseAllocations, type AllocCharge, type AllocLine, type ApplyOrder } from "./allocate";
import { cents } from "../money/charge-corrections";

/** The transaction fields the backfill reads. */
export interface BackfillTx {
  id: string;
  organization?: unknown;
  member?: unknown;
  amount?: unknown;
  net_amount?: unknown;
  status?: string | null;
  payment_request?: unknown;
  metadata?: unknown;
  stripe_payment_intent_id?: string | null;
  stripe_charge_id?: string | null;
  date_created?: string | null;
  received_on?: string | null;
}

export const BACKFILL_TX_FIELDS = [
  "id", "organization", "member", "amount", "net_amount", "status", "payment_request", "metadata",
  "stripe_payment_intent_id", "stripe_charge_id", "date_created",
];

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** The charges a transaction names: `payment_request` first, then `metadata.charge_ids` (comma list or array). */
export function chargeIdsOf(tx: Pick<BackfillTx, "payment_request" | "metadata">): string[] {
  const out: string[] = [];
  const first = idOf(tx.payment_request);
  if (first) out.push(first);
  let meta: any = tx.metadata;
  if (typeof meta === "string") {
    try {
      meta = JSON.parse(meta);
    } catch {
      meta = null;
    }
  }
  const raw = meta && typeof meta === "object" ? meta.charge_ids : null;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  for (const id of list) {
    const s = String(id ?? "").trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** What of the payment was refunded, in cents: all of it when `refunded`, else amount less a lower net. */
export function refundedCentsOf(tx: Pick<BackfillTx, "amount" | "net_amount" | "status">): number {
  const amount = Math.max(0, cents(tx.amount));
  if (tx.status === "refunded") return amount;
  if (tx.net_amount == null || tx.net_amount === "") return 0;
  const net = cents(tx.net_amount);
  return net < amount ? Math.min(amount, amount - Math.max(0, net)) : 0;
}

/** The `refund_ref` of a backfilled reversal: Stripe's shape when there is a charge id. */
export const backfillRefundRef = (tx: Pick<BackfillTx, "id" | "stripe_charge_id">, refundedCents: number): string =>
  tx.stripe_charge_id ? `${tx.stripe_charge_id}:${refundedCents}` : `backfill:${tx.id}:${refundedCents}`;

export interface BackfillPlan {
  /** `payment` and `credit` lines, summing to the payment's amount. */
  lines: AllocLine[];
  /** `refund` lines (empty when nothing was refunded). */
  refundLines: AllocLine[];
  refundRef: string | null;
  creditCents: number;
  refundedCents: number;
}

/**
 * The rows for one transaction. `charges` are this org's charges among those
 * the transaction names, with `remainingCents` set to each one's capacity
 * (what it shows paid that no allocation carries, less what earlier
 * transactions in the same run already claimed).
 */
export function planBackfill(input: {
  tx: BackfillTx;
  charges: AllocCharge[];
  order: ApplyOrder;
  operatingFundId: string;
}): BackfillPlan {
  const amount = Math.max(0, cents(input.tx.amount));
  const refundedCents = refundedCentsOf(input.tx);
  const held = amount - refundedCents;
  const split = allocatePayment({ amountCents: held, charges: input.charges, order: input.order, operatingFundId: input.operatingFundId });
  const lines = split.lines.filter((l) => l.amountCents > 0);
  if (refundedCents > 0) {
    const credit = lines.find((l) => l.kind === "credit");
    if (credit) credit.amountCents += refundedCents;
    else lines.push({ kind: "credit", chargeId: null, fundId: input.operatingFundId, amountCents: refundedCents });
  }
  const creditCents = lines.filter((l) => l.kind === "credit").reduce((s, l) => s + l.amountCents, 0);
  const refundLines = refundedCents > 0 ? reverseAllocations(refundedCents, lines) : [];
  return {
    lines,
    refundLines,
    refundRef: refundedCents > 0 ? backfillRefundRef(input.tx, refundedCents) : null,
    creditCents,
    refundedCents,
  };
}

/** The YYYY-MM-DD a backfilled row is dated: the day received, else the day the transaction was written. */
export function backfillDate(tx: Pick<BackfillTx, "received_on" | "date_created">): string {
  const d = tx.received_on || tx.date_created;
  const parsed = d ? new Date(d) : null;
  return parsed && Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
}

/**
 * The capacity of each charge: what it shows paid that no allocation row
 * carries. `allocated` is the sum of every allocation on it, by charge id.
 */
export function capacityOf(charge: { id: string; amount_paid?: unknown }, allocated: Map<string, number>): number {
  return Math.max(0, cents(charge.amount_paid) - (allocated.get(String(charge.id)) ?? 0));
}

/**
 * `payment_transactions.metadata` key set on every transaction the app books
 * through allocations (the webhook, the record route). A marked transaction
 * with no `payment`/`credit` rows is an unfinished booking: its charges have
 * not moved, so finishing it splits by what they still owe. An unmarked one
 * with no rows was booked before allocations existed and is backfilled.
 */
export const ALLOCATION_MARK = "books_allocations";

export function isAllocationBooking(metadata: unknown): boolean {
  let meta: any = metadata;
  if (typeof meta === "string") {
    try {
      meta = JSON.parse(meta);
    } catch {
      return false;
    }
  }
  const v = meta && typeof meta === "object" ? meta[ALLOCATION_MARK] : undefined;
  return v === true || v === "1" || v === 1;
}
