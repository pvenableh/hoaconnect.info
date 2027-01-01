/** DELETE /api/org/vendors/:id/records/:recordId?orgId — the record and its file. */
import { bankOrgId } from "#core/server/utils/bank";
import { removeRecord } from "#core/server/utils/vendor-history";

export default defineEventHandler(async (event) => {
  await removeRecord(event, await bankOrgId(event, getQuery(event).orgId), String(getRouterParam(event, "id") ?? ""), String(getRouterParam(event, "recordId") ?? ""));
  return { ok: true };
});
