// GET /api/hoa/features?orgId= — what the Features page reads: the community's
// switches and the operator's locks WITH their reasons. Admins only: the public
// payload carries `locked_keys` and no reason text (docs/spec-calm-shell.md Q5).
import { requireAdminAccess } from "#core/server/utils/admin-auth";
import { loadFeatureOrg } from "#core/server/utils/features";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireAdminAccess(event, orgId);
  const org = await loadFeatureOrg(orgId);
  const locks = org.feature_locks && typeof org.feature_locks === "object" && !Array.isArray(org.feature_locks) ? org.feature_locks : {};
  return { modules: org.modules && typeof org.modules === "object" ? org.modules : {}, locks };
});
