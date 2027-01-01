/** DELETE /api/org/vendors/:id/contacts/:contactId?orgId */
import { bankOrgId } from "#core/server/utils/bank";
import { removeContact } from "#core/server/utils/vendor-history";

export default defineEventHandler(async (event) => {
  await removeContact(event, await bankOrgId(event, getQuery(event).orgId), String(getRouterParam(event, "id") ?? ""), String(getRouterParam(event, "contactId") ?? ""));
  return { ok: true };
});
