/** GET /api/org/vendors/for-project?orgId&project — the proposals and contracts kept for one project (docs/spec-vendor-history.md). */
import { bankOrgId } from "#core/server/utils/bank";
import { projectRecords } from "#core/server/utils/vendor-history";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  return projectRecords(event, await bankOrgId(event, q.orgId), String(q.project ?? ""));
});
