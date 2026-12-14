/**
 * Payout shapes and words the Bank and Receivables screens share
 * (docs/spec-payments-desk.md §7.3). The shapes are what
 * /api/org/money/payouts answers; money is dollars.
 */
import { money } from "./bank";

export interface PayoutCandidate {
  transactionId: string;
  date: string;
  amount: number;
  accountName: string | null;
}

export interface Payout {
  id: string;
  stripePayoutId: string | null;
  amount: number;
  status: "pending" | "in_transit" | "paid" | "failed" | "canceled";
  arrivalDate: string | null;
  automatic: boolean;
  accountName: string | null;
  failureMessage: string | null;
  itemsRead: boolean;
  /** Made by the routed-payouts job (each fund's money to its own bank account). */
  routed?: boolean;
  /** What a routed payout sent each fund. */
  lines?: Array<{ fundId: string; name: string; amount: number }>;
  matched: { transactionId: string; date: string } | null;
  candidates: PayoutCandidate[];
}

export interface PayoutList {
  canMatch: boolean;
  payouts: Payout[];
}

export interface PayoutRecord {
  canMatch: boolean;
  itemsError: boolean;
  payout: Payout;
  totals: { gross: number | null; fees: number | null; refunds: number | null; other: number | null };
  items: Array<{ type: string; amount: number; ref: string | null }>;
  payments: Array<{ id: string; household: string; unit: string | null; what: string; funds: string[]; gross: number; fee: number }>;
  funds: Array<{ name: string; amount: number }>;
  /** Books rule 17, once the items are read: null before. */
  clearing?: { ok: boolean; expected: number; paid: number; gap: number; words: string | null; problems: string[] } | null;
}

export const PAYOUT_STATUS: Readonly<Record<Payout["status"], { label: string; tone: "ok" | "warn" | "bad" | "neutral" }>> = Object.freeze({
  pending: { label: "Pending", tone: "neutral" },
  in_transit: { label: "On its way", tone: "warn" },
  paid: { label: "Paid", tone: "ok" },
  failed: { label: "Failed", tone: "bad" },
  canceled: { label: "Canceled", tone: "neutral" },
});

/** "Sent to Reserve savings" or "Sent to Operating, Roof assessment": a routed payout's funds. */
export const payoutFundsWords = (p: Payout): string | null =>
  p.routed && p.lines?.length ? `Sent to ${p.lines.filter((l) => l.amount !== 0).map((l) => l.name).join(", ")}` : null;

/** "$1,284.50 to Operating checking ••6789". */
export const payoutTitle = (p: Payout): string => `${money(p.amount)}${p.accountName ? ` to ${p.accountName}` : ""}`;

const ITEM_LABELS: Readonly<Record<string, string>> = {
  refund: "Refund",
  payment_refund: "Refund",
  payment_failure_refund: "Returned payment",
  adjustment: "Adjustment",
  application_fee_refund: "Service fee returned",
  unbooked_payment: "Payment not recorded here",
};
export const payoutItemLabel = (type: string): string => ITEM_LABELS[type] ?? type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Bumped after a match or an undo, so every list and the feed read again. */
export const usePayoutsVersion = () => useState("payouts-version", () => 0);
