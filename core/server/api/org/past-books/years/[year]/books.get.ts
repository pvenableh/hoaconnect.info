/**
 * GET /api/org/past-books/years/:year/books?orgId — what the year can carry
 * into the books (docs/spec-past-books.md §9, package PB.7): per fund the
 * adjustment proposal, per home the balance to bring forward and the
 * paid-ahead credit not yet posted, the lists waiting for the board, and
 * whether the year is closed or what keeps it open. Money in cents.
 *
 * Who: admins, `money:read`, the bookkeeper; then payments or funds.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { reportYear } from "#core/server/utils/past-report";
import { intoBooksOf, readIntoBooks } from "#core/server/utils/past-into-books";

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  return intoBooksOf(await readIntoBooks(event, orgId, year), year);
});
