/**
 * Payments on their way (spec-payments-exact §3, decision D-D).
 *
 * A bank (ACH) payment goes `processing` for a few business days before it
 * succeeds or fails. While it does, the transaction is `pending` and nothing
 * is allocated: the charges it names read "On its way", and autopay and late
 * fees leave them alone. These are the pure rules; the webhook writes the
 * rows, `my-charges` and the billing worker read them.
 */
import { parseChargeIds } from "./charge-detail";

export interface PendingTxLike {
  status?: string | null;
  payment_request?: string | { id?: string | null } | null;
  metadata?: unknown;
}

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "string" ? v : typeof v === "object" && (v as { id?: unknown }).id != null ? String((v as { id: unknown }).id) : null;

/** The charge ids a payment names: `metadata.charge_ids`, else its one `payment_request`. */
export function chargeIdsOfTransaction(tx: PendingTxLike): string[] {
  const md = tx.metadata && typeof tx.metadata === "object" ? (tx.metadata as Record<string, unknown>) : {};
  const ids = parseChargeIds(md.charge_ids);
  if (ids.length) return ids;
  const one = idOf(tx.payment_request) ?? (typeof md.payment_request_id === "string" && md.payment_request_id ? md.payment_request_id : null);
  return one ? [one] : [];
}

/** Every charge with a `pending` payment on it. Rows of any other status are ignored. */
export function chargesOnTheirWay(transactions: Iterable<PendingTxLike>): Set<string> {
  const out = new Set<string>();
  for (const tx of transactions) {
    if (tx.status !== "pending") continue;
    for (const id of chargeIdsOfTransaction(tx)) out.add(id);
  }
  return out;
}

/** The read every caller makes: this community's pending payments, only what the rules need. */
export const PENDING_TX_FIELDS = ["status", "payment_request", "metadata"] as const;

/** Label a charge with a payment on its way shows in place of its status. */
export const ON_ITS_WAY_LABEL = "On its way";
