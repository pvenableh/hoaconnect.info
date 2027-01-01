/** POST /api/org/vendors/:id/records — multipart: `orgId`, the record's fields, `recordId` to change one, and `file` (optional). */
import { bankOrgId } from "#core/server/utils/bank";
import { saveRecord } from "#core/server/utils/vendor-history";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const input = Object.fromEntries(parts.filter((p) => p.name && !p.filename).map((p) => [p.name!, p.data.toString("utf8").trim()]));
  return saveRecord(event, await bankOrgId(event, input.orgId), String(getRouterParam(event, "id") ?? ""), input, parts.find((p) => p.name === "file" && p.filename));
});
