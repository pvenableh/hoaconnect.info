/**
 * What an owner's statement counts while QuickBooks leads the community
 * (docs/spec-quickbooks.md Decided 3, 6 and 12). Pure.
 *
 * QuickBooks is the one source of truth for that community's invoices and
 * payments, so while it leads:
 *
 * - nothing is paid online: not a mirrored charge (Q3, paid in QuickBooks),
 *   and not a charge the app made before connecting (no new money moves
 *   through it; it stays as it was, read-only);
 * - the balance is the mirror's: a charge the app made before connecting is
 *   listed but not counted, because QuickBooks owns what is owed now and
 *   carrying the same dues on both sides would count them twice;
 * - the credit is the mirror's: an unapplied QuickBooks payment (allocation
 *   rows the mirror wrote, `refund_ref` `qbo:…`) and never an app credit
 *   held from before, and no part of it is promised to a charge, because
 *   QuickBooks applies it, not the billing worker.
 *
 * When QuickBooks does not lead (no link, or the link is frozen) every row
 * counts as it always did; mirrored charges are still never paid online.
 */

/** Allocation rows the QuickBooks mirror wrote carry `refund_ref = qbo:<realm>:…` (core/shared/funds/dedupe.ts qboBookingRef). */
export function isMirroredAllocation(a: { refund_ref?: unknown }): boolean {
  return typeof a.refund_ref === "string" && a.refund_ref.startsWith("qbo:");
}

/** The allocation rows that make an owner's credit: only the mirror's while QuickBooks leads. */
export function creditRowsFor<A extends { refund_ref?: unknown }>(leads: boolean, rows: readonly A[]): A[] {
  return leads ? rows.filter(isMirroredAllocation) : [...rows];
}

const mirrored = (c: { source?: unknown }): boolean => c.source === "quickbooks";

/** Does this charge count in the owner's balance? */
export function countsInBalance(leads: boolean, c: { source?: unknown }): boolean {
  return !leads || mirrored(c);
}

/** May the owner pay this charge online? */
export function payableOnline(leads: boolean, c: { source?: unknown }): boolean {
  return !leads && !mirrored(c);
}
