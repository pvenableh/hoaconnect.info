/**
 * The calling user's resolved actor hats + capabilities for an org. Drives
 * client-side UI gating (<RoleGate> / useCapabilities) so the chrome a user sees
 * matches what the server will allow. NOT an enforcement point — routes still
 * re-check server-side.
 *
 * The PM `projects` grant is layered on top of the static matrix in
 * resolveCapabilities (server/utils/role-context.ts), the same way
 * project-access.ts layers it, so the UI reflects grant-specific access.
 * /api/org/role-context returns the same pair from the same function.
 *
 * `ai`: which AI surfaces this caller may use, from the function the AI routes
 * enforce with (server/utils/ai-access.ts).
 */
import { aiAllowedFor } from "#core/server/utils/ai-access";
import { seedFeatureOrg } from "#core/server/utils/features";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const query = getQuery(event);
  const orgId = String(query.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  // The community's AI settings ride in the same request as the caller's standing.
  const read = await batchWithAccessSnapshot(event, orgId, {
    ai_org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["modules", "feature_locks", "ai_access"], limit: 1 },
  }).catch(() => null);
  if (read?.ai_org?.[0]) seedFeatureOrg(event, orgId, read.ai_org[0]);

  const [standing, ai] = await Promise.all([resolveCapabilities(event, orgId), aiAllowedFor(event, orgId)]);
  return { ...standing, ai };
});
