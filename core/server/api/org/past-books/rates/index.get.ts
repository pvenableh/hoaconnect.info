/**
 * GET /api/org/past-books/rates?orgId — the past rates: what each home owed,
 * from which month, split how between funds (docs/spec-past-books.md §6.1,
 * §13), with the homes and funds the sheet picks from.
 *
 * Who: admins, `money:read`, the bookkeeper; then payments or funds. `canEdit`
 * says whether the caller may change them (admins, the Treasurer and the Secretary).
 */
import { bankOrgId } from "#core/server/utils/bank";
import { readPastRates } from "#core/server/utils/past-rate-routes";

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  return readPastRates(event, orgId);
});
