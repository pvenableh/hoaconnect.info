/**
 * What an owner's statement counts with QuickBooks linked
 * (docs/spec-quickbooks-push.md §4.1, replacing docs/spec-quickbooks.md
 * Decided 12's balance rule). Pure.
 *
 * Each function takes either today's `leads` boolean (QuickBooks bills: a
 * live link in `quickbooks_leads`) or a view `{ mode, link }`. The boolean is
 * what every caller passes while the push flag is off, and it behaves exactly
 * as before: `true` is setup C with no writing started.
 *
 * - **No link, or frozen**: every row counts; copied charges are never paid
 *   online.
 * - **B** (`app_leads`): the app's own books. Everything counts as without
 *   QuickBooks; any open charge may be paid online.
 * - **C** (`quickbooks_leads`): charges copied from QuickBooks count; charges
 *   the app made before connecting are listed and not counted. Credits count
 *   when they are the mirror's (`refund_ref` `qbo:…`), or come from a payment
 *   whose `originOf` is `app` and that is dated on or after `push_from`. A
 *   copied charge with a `qbo_id` is paid online when an online method is on.
 */
import { originDay, originOf, type OriginRow } from "./origin";

export interface OwnerViewLink {
  push_from?: string | null;
}

export interface OwnerView {
  /** The link's mode; null without a link in force (none, or frozen). */
  mode: "app_leads" | "quickbooks_leads" | null;
  link: OwnerViewLink | null;
  /** Setup C: an online method is on (`payableOnline`). */
  onlineOn?: boolean;
}

export type OwnerViewInput = boolean | OwnerView;

const viewOf = (v: OwnerViewInput): OwnerView =>
  typeof v === "boolean" ? { mode: v ? "quickbooks_leads" : null, link: null, onlineOn: false } : v;

/** Allocation rows the QuickBooks mirror wrote carry `refund_ref = qbo:<realm>:…` (core/shared/funds/dedupe.ts qboBookingRef). */
export function isMirroredAllocation(a: { refund_ref?: unknown }): boolean {
  return typeof a.refund_ref === "string" && a.refund_ref.startsWith("qbo:");
}

/** An allocation row, with its transaction when the caller read it (an id alone reads as not ours). */
export interface ViewAllocation {
  refund_ref?: unknown;
  transaction?: unknown;
}

/** Was this allocation booked from a payment of ours made since writing started? */
function fromOurPayment(a: ViewAllocation, link: OwnerViewLink | null): boolean {
  const from = link?.push_from;
  if (!from || !a.transaction || typeof a.transaction !== "object") return false;
  const tx = a.transaction as OriginRow;
  const day = originDay(tx);
  return originOf(tx, link) === "app" && !!day && day >= from.slice(0, 10);
}

/** The allocation rows that make an owner's credit. */
export function creditRowsFor<A extends ViewAllocation>(view: OwnerViewInput, rows: readonly A[]): A[] {
  const v = viewOf(view);
  if (v.mode !== "quickbooks_leads") return [...rows];
  return rows.filter((a) => isMirroredAllocation(a) || fromOurPayment(a, v.link));
}

/** A charge as the view reads it. */
export interface ViewCharge {
  source?: unknown;
  origin?: unknown;
  qbo_id?: unknown;
}

const mirrored = (c: ViewCharge): boolean => c.source === "quickbooks" || c.origin === "quickbooks";

/** Does this charge count in the owner's balance? */
export function countsInBalance(view: OwnerViewInput, c: ViewCharge): boolean {
  const v = viewOf(view);
  return v.mode !== "quickbooks_leads" || mirrored(c);
}

/** May the owner pay this charge online? (The caller checks that it is open.) */
export function payableOnline(view: OwnerViewInput, c: ViewCharge): boolean {
  const v = viewOf(view);
  if (v.mode === "app_leads") return true;
  if (v.mode === "quickbooks_leads") return !!v.link?.push_from && !!v.onlineOn && mirrored(c) && !!c.qbo_id;
  return !mirrored(c);
}
