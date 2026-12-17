/**
 * Each payout clears to $0.00 (docs/spec-payments-desk.md §18.2, D-40; books
 * rule 17; package 4.8). Rule 14 checks that Stripe's listing is whole; this
 * checks that OUR rows say the same:
 *
 *   amount = Σ payments in it (amount − stripe_fee − platform_fee)
 *          + Σ refunds, application-fee refunds, returns, disputes, adjustments
 *
 * A legacy destination charge (before D-1) keeps `amount − platform_fee`: the
 * platform paid Stripe's fee. A payment Stripe lists that no row of ours is
 * linked to is left out of our figure, so it shows as the gap. A refund or
 * return must be one we booked. Pure, integer cents.
 */
import { storedItemsOf, DESTINATION_PAYMENT, type PayoutItem, type StoredPayout } from "./payout-items";

export interface ClearingTx {
  id: string;
  status?: string | null;
  amount?: unknown;
  net_amount?: unknown;
  stripe_fee?: unknown;
  platform_fee?: unknown;
  stripe_charge_id?: string | null;
  stripe_payment_intent_id?: string | null;
  payout?: unknown;
}

export interface ClearingRow {
  kind: "payment" | "item";
  /** Our transaction id, or Stripe's `re_…`/`dp_…`. */
  ref: string | null;
  /** `payment`, or the balance transaction's type. */
  type: string;
  cents: number;
  problem?: string;
}

export interface PayoutClearing {
  ok: boolean;
  /** What our books say the payout should be. */
  expectedCents: number;
  /** What Stripe paid. */
  paidCents: number;
  /** Stripe less our books. */
  gapCents: number;
  rows: ClearingRow[];
  /** Rows that do not agree even when the total does. */
  problems: string[];
}

const toCents = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : 0;
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const usd = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const REFUND_ITEMS = new Set(["refund", "payment_refund", "payment_failure_refund"]);

/** What a transaction gave back to the payer so far. */
function refundedCentsOf(t: Pick<ClearingTx, "status" | "amount" | "net_amount">): number {
  const gross = toCents(t.amount);
  if (t.net_amount != null && t.net_amount !== "") return Math.max(0, gross - toCents(t.net_amount));
  return t.status === "refunded" || t.status === "failed" ? gross : 0;
}

/**
 * Money that was taken: succeeded, or succeeded and later given back. A
 * payment that failed after it had succeeded has `net_amount` 0 (the webhook's
 * `returnPayment`); one that failed while clearing never had one written.
 */
export const wasTaken = (t: Pick<ClearingTx, "status" | "amount" | "net_amount">) =>
  t.status === "succeeded" ||
  t.status === "refunded" ||
  (t.status === "failed" && t.net_amount != null && t.net_amount !== "" && refundedCentsOf(t) === toCents(t.amount));

export function clearPayout(
  payout: Pick<StoredPayout, "id" | "amount" | "items">,
  /** The community's transactions: those in this payout, and any a refund item names. */
  txs: readonly ClearingTx[],
  /** The refs of the reversals booked (`payment_allocations.refund_ref`). */
  refundRefs: ReadonlySet<string> = new Set(),
  /** Refund items of the community's other payouts, so two cannot claim one booked refund. */
  otherItems: readonly PayoutItem[] = [],
): PayoutClearing {
  const items = storedItemsOf(payout.items);
  const destination = new Set(items.filter((i) => i.type === DESTINATION_PAYMENT).map((i) => String(i.ref)));
  const rows: ClearingRow[] = [];
  const problems: string[] = [];

  for (const t of txs) {
    if (idOf(t.payout) !== payout.id) continue;
    const cents = toCents(t.amount) - toCents(t.platform_fee) - (destination.has(t.id) ? 0 : toCents(t.stripe_fee));
    const problem = wasTaken(t) ? undefined : `${t.stripe_payment_intent_id || t.id.slice(0, 8)} is ${t.status || "without a status"}, not succeeded`;
    if (problem) problems.push(problem);
    rows.push({ kind: "payment", ref: t.id, type: "payment", cents, ...(problem ? { problem } : {}) });
  }

  const byCharge = new Map(txs.filter((t) => t.stripe_charge_id).map((t) => [String(t.stripe_charge_id), t]));
  const claimed = new Map<string, number>();
  for (const i of otherItems) {
    if (i.charge && REFUND_ITEMS.has(i.type)) claimed.set(i.charge, (claimed.get(i.charge) ?? 0) + Math.abs(i.cents));
  }

  for (const i of items) {
    // A payment we could not name is not in our books: it is the gap.
    if (i.type === "unbooked_payment" || i.type === DESTINATION_PAYMENT) continue;
    let problem: string | undefined;
    if (REFUND_ITEMS.has(i.type)) {
      const tx = i.charge ? byCharge.get(i.charge) : undefined;
      if (tx) {
        const total = (claimed.get(i.charge!) ?? 0) + Math.abs(i.cents);
        claimed.set(i.charge!, total);
        const booked = refundedCentsOf(tx);
        if (total > booked) problem = `Refund ${i.ref}: Stripe took ${usd(total)} back from that payment, our books ${usd(booked)}`;
      } else if (!i.ref || !refundRefs.has(`refund:${i.ref}`)) {
        problem = `Refund ${i.ref ?? "(no id)"} of ${usd(Math.abs(i.cents))} is not booked here`;
      }
    }
    if (problem) problems.push(problem);
    rows.push({ kind: "item", ref: i.ref, type: i.type, cents: i.cents, ...(problem ? { problem } : {}) });
  }

  const expectedCents = rows.reduce((s, r) => s + r.cents, 0);
  const paidCents = toCents(payout.amount);
  const gapCents = paidCents - expectedCents;
  return { ok: gapCents === 0 && problems.length === 0, expectedCents, paidCents, gapCents, rows, problems };
}

/** "our books say $1,284.50, Stripe paid $1,283.70 (−$0.80)". */
export const clearingWords = (c: Pick<PayoutClearing, "expectedCents" | "paidCents" | "gapCents">): string =>
  `our books say ${usd(c.expectedCents)}, Stripe paid ${usd(c.paidCents)} (${c.gapCents > 0 ? "+" : ""}${usd(c.gapCents)})`;
