/**
 * POST /api/org/past-books/rates/suggest `{ orgId }` — monthly rates the
 * confirmed owner payments suggest (docs/spec-past-books.md §6.3): "31 of 36
 * homes paid $400.00 a month from January 2026". Writes nothing; a person
 * saves one as a rate taken from payments.
 *
 * Who: admins, the Treasurer and the Secretary; then payments or funds.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { suggestPastRates } from "#core/server/utils/past-rate-routes";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  return suggestPastRates(event, orgId);
});
