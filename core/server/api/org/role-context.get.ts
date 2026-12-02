/**
 * GET /api/org/role-context?orgId= — the caller's RoleContext in one org
 * (docs/spec-role-context.md), plus the actor hats and capabilities that
 * /api/org/capabilities returns, so one fetch serves both.
 *
 * Org-scoped: the context is the session user's own, in the org asked for. A
 * caller with no active or pending membership there gets 403 (the App Admin
 * excepted), so this cannot be used to learn anything about another community.
 * Drives UI only — routes still enforce on their own.
 *
 * `billed`: has a tenant ever been charged here? A tenant's dock offers
 * Payments only then (registry `navEntriesFor`); an owner always pays dues, so
 * the read is made for a tenant alone and is null for everyone else.
 */
import { readItems } from "@directus/sdk";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const { context, allowed } = await getRoleContext(event, orgId);
  if (!allowed) throw createError({ statusCode: 403, message: "Not a member of this community" });

  const [{ actors, capabilities }, billed] = await Promise.all([
    resolveCapabilities(event, orgId),
    context.residency === "tenant" && context.membershipId ? tenantBilled(orgId, context.membershipId) : Promise.resolve(null),
  ]);
  return { context, actors, capabilities, billed };
});

/** Any charge on the caller's own membership that is not a draft or withdrawn. Unknown on failure. */
async function tenantBilled(orgId: string, membershipId: string): Promise<boolean | null> {
  try {
    const rows = await getTypedDirectus().request(
      readItems("payment_requests" as any, {
        filter: { member: { _eq: membershipId }, organization: { _eq: orgId }, status: { _nin: ["draft", "canceled"] } },
        fields: ["id"],
        limit: 1,
      } as any),
    );
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return null;
  }
}
