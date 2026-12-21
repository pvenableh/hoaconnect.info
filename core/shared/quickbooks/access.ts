/**
 * Who may do what with the QuickBooks connection (docs/spec-quickbooks.md §3,
 * Decided 2). Pure: inputs are rows the route already read.
 *
 * - Connect: admin, or a manager holding the `quickbooks` grant (only with
 *   QuickBooks writing on, spec-quickbooks-push §7). Disconnect, change
 *   company, who does what, the accounts: admin only.
 * - Settling a hold or a waiting write: admin, or a manager with `billing`.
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
  canDisconnect: boolean;
  canChangeCompany: boolean;
  canChoose: boolean;
  canMapAccounts: boolean;
  canSettle: boolean;
}

export function quickbooksAccessFrom(input: {
  isAdmin: boolean;
  /** capabilitiesFor(the caller's current seats). */
  caps: readonly string[];
  /** A Property Manager membership with the `billing` grant. */
  billing: boolean;
  /** A Property Manager membership with the `quickbooks` grant; false while writing is off. */
  connectGrant?: boolean;
}): QuickBooksAccess {
  const { isAdmin, caps, billing, connectGrant = false } = input;
  return {
    canConnect: isAdmin || connectGrant,
    canDisconnect: isAdmin,
    canChangeCompany: isAdmin,
    canChoose: isAdmin,
    canMapAccounts: isAdmin,
    canSettle: isAdmin || billing,
    canMapFunds: isAdmin,
    canMatchCustomers: isAdmin || billing,
    canSync: isAdmin || billing,
    canReadStatus: isAdmin || billing || connectGrant || caps.includes("money:read"),
  };
}
