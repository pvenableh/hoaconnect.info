/**
 * Who may do what in Past Years (docs/spec-past-books.md §11). Pure: the
 * inputs are rows the route already read (orgHatsFrom, capabilitiesFor).
 * Bank access has no `bookkeeper`, so the worksheet has its own.
 *
 *   read                     admin, `money:read`, a manager with `bookkeeper`
 *   upload (statements, unlinked accounts, rates, grid, close, share, ask)
 *                            admin, `money:bill`, `records:keep` (the Treasurer and
 *                            the Secretary)
 *   label                    admin, `money:enter`, a manager with `bookkeeper`
 *   reopen a closed year     admin
 */

export interface PastBooksAccess {
  canRead: boolean;
  canUpload: boolean;
  canLabel: boolean;
  canReopen: boolean;
}

export function pastBooksAccess(input: {
  isAdmin: boolean;
  /** capabilitiesFor(the caller's current seats). */
  caps: readonly string[];
  /** A Property Manager membership with the `bookkeeper` grant. */
  bookkeeper: boolean;
}): PastBooksAccess {
  const { isAdmin, caps, bookkeeper } = input;
  return {
    canRead: isAdmin || caps.includes("money:read") || bookkeeper,
    canUpload: isAdmin || caps.includes("money:bill") || caps.includes("records:keep"),
    canLabel: isAdmin || caps.includes("money:enter") || bookkeeper,
    canReopen: isAdmin,
  };
}
