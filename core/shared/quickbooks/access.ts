/**
 * Who may do what with the QuickBooks connection (docs/spec-quickbooks.md §3,
 * Decided 2). Pure: inputs are rows the route already read.
 *
 * - Connect, disconnect, change company; fund mapping: admin only.
 * - Customer matching and Sync now: admin, or a manager with `billing`.
 * - Status, runs, unmatched counts: admin, a board seat (`money:read`) or a
 *   manager with `billing`.
 * - Owners and other members see nothing of the connection (routes answer 404).
 * Mirrored charges are read like any charge; app writes while QuickBooks leads
 * are the lead lock's, not this file's.
 */

export interface QuickBooksAccess {
  canConnect: boolean;
  canMapFunds: boolean;
  canMatchCustomers: boolean;
  canSync: boolean;
  canReadStatus: boolean;
}

export function quickbooksAccessFrom(input: {
  isAdmin: boolean;
  /** capabilitiesFor(the caller's current seats). */
  caps: readonly string[];
  /** A Property Manager membership with the `billing` grant. */
  billing: boolean;
}): QuickBooksAccess {
  const { isAdmin, caps, billing } = input;
  return {
    canConnect: isAdmin,
    canMapFunds: isAdmin,
    canMatchCustomers: isAdmin || billing,
    canSync: isAdmin || billing,
    canReadStatus: isAdmin || billing || caps.includes("money:read"),
  };
}
