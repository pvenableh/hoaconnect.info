/**
 * DELETE /api/org/past-books/reference/:key?orgId — takes one reference-ledger
 * load out whole (package PB.7a). Refused while a year it is in is shared
 * with owners. A reference year left with no rows is removed too.
 *
 * Who: admins, the Treasurer and the Secretary; payments or funds; not while QuickBooks
 * leads; not the demo.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { removeReference } from "#core/server/utils/earlier-history";

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const key = String(getRouterParam(event, "key") || "");
  if (!key) throw createError({ statusCode: 400, message: "Choose a load." });
  return removeReference(event, orgId, key);
});
