/**
 * GET /api/org/money/payment-files?orgId&year — past payments with an invoice,
 * receipt or other document owners may open (docs/spec-transaction-files.md §5).
 * For whoever may open Finances.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { refusePast } from "#core/server/utils/past-books";
import { ownersPaymentFiles } from "#core/server/utils/transaction-files";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await bankOrgId(event, query.orgId);
  const year = Number(query.year);
  if (!Number.isInteger(year) || year < 1990 || year > 2100) refusePast(400, "bad_year", "Choose a year.");
  return ownersPaymentFiles(event, orgId, year);
});
