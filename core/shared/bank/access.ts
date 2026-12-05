/**
 * Who may do what with the bank feed (docs/spec-bank-accounts.md §3). Pure:
 * the inputs are rows the route already read (orgHatsFrom, capabilitiesFor).
 *
 * - Connect, re-link, disconnect, sync now; map accounts: admin only.
 * - Every account with balances, fund vs bank, the feed, its matches and
 *   notes: admin, or a board seat (`money:read`).
 * - Act on the feed (pair, link an expense, ignore, note): admin, or a seat
 *   with `money:enter`.
 * - Match a deposit to a feed row: those, and a manager with `billing`
 *   (deposit candidates only; the feed itself stays closed to them).
 * - An owner sees the balances of `owner_visible` accounts only (Q2).
 * Approving a bank-pair transfer is the approval rule's, unchanged.
 */

export interface BankAccess {
  canConnect: boolean;
  canMap: boolean;
  /** The books view: every account, fund vs bank, the feed and matches. */
  canReadFeed: boolean;
  canMatch: boolean;
  canMatchDeposits: boolean;
  /** Sees the owner view: balances of `owner_visible` accounts only. */
  ownerAccounts: boolean;
}

export function bankAccessFrom(input: {
  isAdmin: boolean;
  /** capabilitiesFor(the caller's current seats). */
  caps: readonly string[];
  /** A Property Manager membership with the `billing` grant. */
  billing: boolean;
  /** An active membership in the community. */
  member: boolean;
}): BankAccess {
  const { isAdmin, caps, billing, member } = input;
  const canReadFeed = isAdmin || caps.includes("money:read");
  const canMatch = isAdmin || (canReadFeed && caps.includes("money:enter"));
  return {
    canConnect: isAdmin,
    canMap: isAdmin,
    canReadFeed,
    canMatch,
    canMatchDeposits: canMatch || billing,
    ownerAccounts: !canReadFeed && member,
  };
}
