/**
 * GET /api/org/past-books/years/:year/owner-view?orgId&unitId — one home's
 * year exactly as its owner will see it on My account (package PB.7a, plan
 * §2.7: "the Treasurer can open any home's page exactly as its owner will see
 * it"), shared or not. Cut at the dates of the home's owner today.
 *
 * Who: admins, the Treasurer and the Secretary; then payments or funds.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { reportYear } from "#core/server/utils/past-report";
import { previewHistory } from "#core/server/utils/earlier-history";
import { refusePast } from "#core/server/utils/past-books";

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const q = getQuery(event);
  const orgId = await bankOrgId(event, q.orgId);
  const unitId = typeof q.unitId === "string" ? q.unitId.trim() : "";
  if (!unitId) refusePast(400, "no_home", "Choose a home.");
  return previewHistory(event, orgId, year, unitId);
});
