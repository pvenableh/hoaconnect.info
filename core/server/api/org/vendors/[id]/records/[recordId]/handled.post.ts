/** POST /api/org/vendors/:id/records/:recordId/handled — `{ orgId, as }`: what was decided about a contract (`kept`, `notice`, `done`), or null to take it back. */
import { bankOrgId } from "#core/server/utils/bank";
import { setContractHandled } from "#core/server/utils/vendor-history";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event)) ?? {};
  return setContractHandled(event, await bankOrgId(event, body.orgId), String(getRouterParam(event, "id") ?? ""), String(getRouterParam(event, "recordId") ?? ""), body.as);
});
