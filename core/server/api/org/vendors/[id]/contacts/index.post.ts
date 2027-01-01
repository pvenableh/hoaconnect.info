/** POST /api/org/vendors/:id/contacts — `{ orgId, contactId?, name, role?, email?, phone?, note? }`: add a person, or change one. */
import { bankOrgId } from "#core/server/utils/bank";
import { saveContact } from "#core/server/utils/vendor-history";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event)) ?? {};
  return { contact: await saveContact(event, await bankOrgId(event, body.orgId), String(getRouterParam(event, "id") ?? ""), body) };
});
