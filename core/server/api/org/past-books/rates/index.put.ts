/**
 * PUT /api/org/past-books/rates `{ orgId, rates }` — the rates sheet as it now
 * stands (docs/spec-past-books.md §6.1, §13): rates left out are removed, new
 * ones made, changed ones written. Every rate is checked first; one refusal
 * (422, named by `index`) writes nothing. A change reaching a closed year is
 * 409 `year_closed`. Answers the sheet as GET does.
 *
 * Who: admins, the Treasurer and the Secretary; then payments or funds, the QuickBooks lock,
 * the demo's read only.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { savePastRates } from "#core/server/utils/past-rate-routes";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  return savePastRates(event, orgId, body.rates);
});
