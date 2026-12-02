/**
 * GET /api/hoa/accounts-last-access?organizationId=…
 *
 * `{ [userId]: last_access }` for the sign-ins linked to this community's
 * members, for the Users page's "Last access". Org admins only. A route because
 * Directus refuses `directus_users.last_access` to every role policy (see
 * scripts/widen-users-read-to-org.ts), so asking for it on the page's own read
 * failed the whole list.
 */
import { readItems, readUsers } from "@directus/sdk";

export default defineEventHandler(async (event) => {
  const organizationId = getQuery(event).organizationId;
  if (typeof organizationId !== "string" || !organizationId) {
    throw createError({ statusCode: 400, statusMessage: "organizationId is required" });
  }
  await requireAdminAccess(event, organizationId);

  const directus = getTypedDirectus();
  const links = (await directus.request(
    (readItems as any)("hoa_members", {
      filter: { organization: { _eq: organizationId }, user: { _nnull: true } },
      fields: ["user"],
      limit: -1,
    })
  )) as Array<{ user: string | { id: string } | null }>;
  const ids = [...new Set(links.map((l) => (typeof l.user === "string" ? l.user : l.user?.id)).filter(Boolean))] as string[];
  if (!ids.length) return {};

  const users = (await directus.request(
    (readUsers as any)({ filter: { id: { _in: ids } }, fields: ["id", "last_access"], limit: -1 })
  )) as Array<{ id: string; last_access: string | null }>;
  return Object.fromEntries(users.map((u) => [u.id, u.last_access ?? null]));
});
