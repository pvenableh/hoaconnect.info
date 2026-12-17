/**
 * Payout shapes and words the Bank and Receivables screens share
 * (docs/spec-payments-desk.md §7.3). The shapes are what
 * /api/org/money/payouts answers; money is dollars.
 */
import { fdate, money } from "./bank";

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
  /** An itemised automatic payout as a sum (the list, with `held=1`). */
  sum?: { payments: number; gross: number; fees: number; refunds: number; other: number } | null;
  matched: { transactionId: string; date: string } | null;
  candidates: PayoutCandidate[];
}

export interface PayoutList {
  canMatch: boolean;
  payouts: Payout[];
  /** What Stripe holds today (the list, with `held=1`). */
  held?: PayoutHeld;
}

export interface PayoutHeld {
  withStripeNow: number;
  readyToSend: number;
  notYetReleased: number;
  readyBy: string | null;
  onItsWay: Array<{ amount: number; accountName: string | null; arrivalDate: string | null }>;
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

/** "a, b, and c". */
const listed = (parts: string[]): string =>
  parts.length < 3 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;

/** The one line above the payouts (docs/spec-payout-clarity.md §5.1); empty parts are left out. */
export function withStripeNowWords(h: PayoutHeld): string {
  const parts: string[] = [];
  if (h.readyToSend > 0) parts.push(`${money(h.readyToSend)} is ready to send`);
  if (h.notYetReleased > 0) parts.push(`${money(h.notYetReleased)} is ready${h.readyBy ? ` by ${fdate(h.readyBy)}` : " soon"}`);
  if (h.onItsWay.length) {
    const amount = money(h.onItsWay.reduce((s, w) => s + Math.round(w.amount * 100), 0) / 100);
    const accounts = [...new Set(h.onItsWay.map((w) => w.accountName ?? "the bank"))];
    const arrives = h.onItsWay.map((w) => w.arrivalDate).filter((d): d is string => !!d).sort()[0];
    const to = accounts.length > 2 ? `${accounts.length} accounts` : accounts.join(" and ");
    parts.push(`${amount} is on its way to ${to}${arrives ? `, arriving ${fdate(arrives)}` : ""}`);
  }
  const owed = h.readyToSend < 0 ? `Stripe is owed ${money(-h.readyToSend)} for a refund or dispute; it comes out of the next payments.` : "";
  const lead = h.withStripeNow > 0 ? `With Stripe now ${money(h.withStripeNow)}.` : "";
  const line = [lead, parts.length ? `${listed(parts)}.` : "", owed].filter(Boolean).join(" ");
  return line || "Nothing is with Stripe now.";
}

/** A payout row's second line; an itemised one reads as the sum that made its amount. */
export function payoutMetaWords(p: Payout): string {
  const s = p.sum;
  const sum = s
    ? [
        `${s.payments} payment${s.payments === 1 ? "" : "s"} ${money(s.gross)}`,
        `fees ${money(s.fees)}`,
        s.refunds ? `refunds ${money(Math.abs(s.refunds))}` : "",
        s.other ? `other ${s.other < 0 ? "−" : ""}${money(Math.abs(s.other))}` : "",
      ].filter(Boolean).join(", ")
    : null;
  // A routed payout's funds come before the account: a phone cuts the line's end (6.5's walk at 375).
  return [p.arrivalDate ? fdate(p.arrivalDate) : "", sum ?? payoutFundsWords(p), p.accountName, PAYOUT_STATUS[p.status].label].filter(Boolean).join(" · ");
}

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
