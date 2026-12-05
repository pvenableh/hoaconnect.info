/**
 * Settling a charge from its allocations (review of claude/funds-ar-b51a1f,
 * findings 3 and 4). Pure, in integer cents.
 *
 * A charge's `amount_paid` is set from the ABSOLUTE sum of every allocation on
 * it, not moved by a delta: two bookings racing on one charge both end at the
 * same number, and a booking replayed after a crash writes the same number
 * again instead of moving the charge twice.
 *
 * Money on a charge that no allocation row carries (a payment booked before
 * allocations existed, a waiver) is kept as a gap. The charge records, in the
 * same write that sets `amount_paid`, which allocation total that amount
 * reflects (`metadata.allocated_cents`), so the gap is always
 * `amount_paid - allocated_cents` and a resend can tell a charge that already
 * moved from one that did not (finding 3) without inferring it from totals.
 *
 * - A stamped charge: gap = amount_paid - stamp.
 * - An unstamped charge (never settled this way): gap = amount_paid - (the sum
 *   before this booking), the sum now less this booking's own lines. Every
 *   settle stamps, so an unstamped charge has not been moved by any booking
 *   since; its lines are not on `amount_paid` yet.
 *
 * What the charge would take past its amount is the excess; a payment booking
 * moves it to the member's credit (allocations.ts settleCharges).
 */
import { cents, fromCents } from "../money/charge-corrections";
import { requestStatusAfter } from "../billing/refund";

/** `payment_requests.metadata` key: the allocation total `amount_paid` reflects, in cents. */
export const ALLOCATED_STAMP = "allocated_cents";

/** The charge's metadata as an object (Directus returns JSON; a string is parsed; anything else is empty). */
export function metadataOf(v: unknown): Record<string, unknown> {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  if (typeof v === "string" && v.trim().startsWith("{")) {
    try {
      const o = JSON.parse(v);
      return o && typeof o === "object" && !Array.isArray(o) ? o : {};
    } catch {
      return {};
    }
  }
  return {};
}

/** The stamp, or null when the charge was never settled from its allocations. */
export function allocatedStampOf(metadata: unknown): number | null {
  const v = metadataOf(metadata)[ALLOCATED_STAMP];
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.round(n) : null;
}

export interface SettleChargeInput {
  status?: string | null;
  amount?: unknown;
  amount_paid?: unknown;
  amount_remaining?: unknown;
  due_date?: string | null;
  paid_at?: string | null;
  metadata?: unknown;
}

export interface Settlement {
  /** The update to write, or null when the row already says so. */
  patch: Record<string, unknown> | null;
  /** Money on the charge no allocation carries. */
  gapCents: number;
  /** What the charge would take past its amount (0 for a canceled charge). */
  excessCents: number;
  paidCents: number;
}

/**
 * Settle one charge from `sumCents` (every allocation on it, this booking's
 * included). `bookingCents` is this booking's own lines on the charge, used
 * only for an unstamped charge.
 */
export function settleCharge(c: SettleChargeInput, sumCents: number, bookingCents: number, nowIso: string = new Date().toISOString()): Settlement {
  const amountCents = Math.max(0, cents(c.amount));
  const paidNow = cents(c.amount_paid);
  const stamp = allocatedStampOf(c.metadata);
  const gapCents = Math.max(0, stamp != null ? paidNow - stamp : paidNow - (sumCents - bookingCents));
  const target = gapCents + Math.round(sumCents);
  const paidCents = Math.min(amountCents, Math.max(0, target));
  const meta = metadataOf(c.metadata);
  const stamped = { ...meta, [ALLOCATED_STAMP]: Math.round(sumCents) };
  const stampSame = stamp === Math.round(sumCents);

  if (c.status === "canceled") {
    const same = paidNow === paidCents && stampSame;
    return { patch: same ? null : { amount_paid: fromCents(paidCents), metadata: stamped }, gapCents, excessCents: 0, paidCents };
  }
  const excessCents = Math.max(0, target - amountCents);
  const status = requestStatusAfter({ amount: fromCents(amountCents), due_date: c.due_date ?? null }, fromCents(paidCents), nowIso);
  const same =
    stampSame &&
    paidNow === paidCents &&
    c.amount_remaining != null &&
    cents(c.amount_remaining) === amountCents - paidCents &&
    c.status === status &&
    (status === "paid") === !!c.paid_at;
  return {
    patch: same
      ? null
      : {
          amount_paid: fromCents(paidCents),
          amount_remaining: fromCents(amountCents - paidCents),
          status,
          paid_at: status === "paid" ? c.paid_at || nowIso : null,
          metadata: stamped,
        },
    gapCents,
    excessCents,
    paidCents,
  };
}

/** An allocation row on a charge, as the excess split reads it. */
export interface ChargeAllocRow {
  id?: unknown;
  amount: unknown;
  date_created?: string | null;
}

const byAge = (a: ChargeAllocRow, b: ChargeAllocRow) => {
  const da = String(a.date_created ?? "");
  const db = String(b.date_created ?? "");
  if (da !== db) return da < db ? -1 : 1;
  return String(a.id ?? "").localeCompare(String(b.id ?? ""), undefined, { numeric: true });
};

/**
 * How much of a charge's excess the rows `mine` picks must give up. The money
 * that arrived last gives way: the gap counts as oldest, and the excess is
 * taken from the positive rows newest first. Every booking that reads the same
 * rows computes the same split, so two racing bookings never both give it up.
 */
export function excessShare(rows: ChargeAllocRow[], excessCents: number, mine: (r: ChargeAllocRow) => boolean): number {
  let left = Math.max(0, Math.round(excessCents));
  let share = 0;
  const newestFirst = rows.filter((r) => cents(r.amount) > 0).sort(byAge).reverse();
  for (const r of newestFirst) {
    if (left <= 0) break;
    const take = Math.min(cents(r.amount), left);
    if (mine(r)) share += take;
    left -= take;
  }
  return share;
}

/** The stamp moved by a delta, for a writer that still moves a charge by its lines (billing-worker). Null when unstamped. */
export function stampAfterDelta(metadata: unknown, deltaCents: number): Record<string, unknown> | null {
  const stamp = allocatedStampOf(metadata);
  if (stamp == null) return null;
  return { ...metadataOf(metadata), [ALLOCATED_STAMP]: stamp + Math.round(deltaCents) };
}
