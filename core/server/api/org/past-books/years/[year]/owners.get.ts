/**
 * GET /api/org/past-books/years/:year/owners?orgId — the year's Owners part
 * (package PB.7a): what owners see, the months it can be shared through and
 * why the next cannot (docs/spec-finance-year-parts.md §3.5), the homes to
 * preview, the owners' Something Looks Wrong notes, and a reference ledger's
 * loads.
 *
 * Who: admins, `money:read`, the bookkeeper; then payments or funds.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { reportYear } from "#core/server/utils/past-report";
import { ownersPart } from "#core/server/utils/earlier-history";

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  return ownersPart(event, orgId, year);
});
