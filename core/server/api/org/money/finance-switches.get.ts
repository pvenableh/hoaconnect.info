/**
 * GET /api/org/money/finance-switches?orgId= — the two Finances switches for
 * Setup › Payments: { owners_see_finances, owners_see_vendors }. Admin only.
 * Unset reads as the default: finances on, vendors off.
 */
import { readItems } from "@directus/sdk";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "expenses");
  const [org] = ((await getTypedDirectus().request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["owners_see_finances", "owners_see_vendors"] as never, limit: 1 })
  )) ?? []) as any[];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });
  return { owners_see_finances: org.owners_see_finances !== false, owners_see_vendors: org.owners_see_vendors === true };
});
