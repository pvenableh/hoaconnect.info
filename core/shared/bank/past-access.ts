/**
 * Who may do what in Past Years (docs/spec-past-books.md §11). Pure: the
 * inputs are rows the route already read (orgHatsFrom, capabilitiesFor).
 * Bank access has no `bookkeeper`, so the worksheet has its own.
 *
 *   read                     admin, `money:read`, a manager with `bookkeeper`, and
 *                            whoever may grant a helper (the switched-on manager)
 *   upload (statements, unlinked accounts, rates, grid, close, share, ask)
 *                            admin, `money:bill`, `records:keep` (the Treasurer and
 *                            the Secretary)
 *   label                    admin, `money:enter`, a manager with `bookkeeper`
 *   reopen a closed year     admin
 *   note on a row            whoever reads, and a past books helper (PB.11)
 *   suggest a label          a helper at the `suggest` level (the board labels)
 *   grant a helper           admin, the President, `records:keep`; a property
 *                            manager once the board allows it (past-helpers.ts)
 *   confirm a helper's       the same people who grant (PB.11a, Peter 2026-12-13);
 *   suggestion               a director, or the bookkeeper grant alone, labels but
 *                            does not confirm it. The assistant's suggestions are
 *                            labelling's own rule.
 *   ask a question           admin, the President, `records:keep`: never a manager
 *                            through the board's switch (open-questions.ts)
 *
 * A helper's `canRead` stays false: each read route opts in to helpers
 * (`pastBooksGate`'s `helper`), so a route added later never shows them more.
 */
import type { HelperLevel } from "./past-helpers";

export interface PastBooksAccess {
  canRead: boolean;
  canUpload: boolean;
  canLabel: boolean;
  canReopen: boolean;
  canNote: boolean;
  canSuggest: boolean;
  canGrant: boolean;
  canConfirmHelper: boolean;
  /** Ask a person a question, close it, pass it on, write an answer down. */
  canAsk: boolean;
}

export function pastBooksAccess(input: {
  isAdmin: boolean;
  /** capabilitiesFor(the caller's current seats). */
  caps: readonly string[];
  /** A Property Manager membership with the `bookkeeper` grant. */
  bookkeeper: boolean;
  /** The caller's past books helper grant that holds now (PB.11). */
  helper?: HelperLevel | null;
  /** canGrantHelpers' answer (past-helpers.ts). */
  canGrant?: boolean;
  /** canGrantHelpers' answer with `manager: false` (open-questions.ts, D10). */
  canAsk?: boolean;
}): PastBooksAccess {
  const { isAdmin, caps, bookkeeper } = input;
  const canGrant = input.canGrant === true;
  // Granting and confirming a helper's work need the page (PB.11a).
  const canRead = isAdmin || caps.includes("money:read") || bookkeeper || canGrant;
  return {
    canRead,
    canUpload: isAdmin || caps.includes("money:bill") || caps.includes("records:keep"),
    canLabel: isAdmin || caps.includes("money:enter") || bookkeeper,
    canReopen: isAdmin,
    canNote: canRead || !!input.helper,
    canSuggest: input.helper === "suggest",
    canGrant,
    canConfirmHelper: canGrant,
    canAsk: input.canAsk === true,
  };
}
