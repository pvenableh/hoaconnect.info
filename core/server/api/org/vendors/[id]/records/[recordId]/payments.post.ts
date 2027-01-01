/** POST /api/org/vendors/:id/records/:recordId/payments — `{ orgId, payments }`: the payments made under it, all of them. */
import { bankOrgId } from "#core/server/utils/bank";
import { setRecordPayments } from "#core/server/utils/vendor-history";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event)) ?? {};
  return setRecordPayments(event, await bankOrgId(event, body.orgId), String(getRouterParam(event, "id") ?? ""), String(getRouterParam(event, "recordId") ?? ""), body.payments);
});
