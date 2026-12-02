/**
 * GET /api/hoa/join-requests?organizationId=…
 *
 * The pending join requests of one community, for the Users page. Org admins
 * only. A route rather than a read from the browser because no role policy
 * reads `hoa_join_requests` (scripts/create-join-requests-collection.ts: "all
 * reads/writes go through server routes using the admin token"): the page's own
 * read was refused with a 500 for every admin.
 */
import { readItems } from "@directus/sdk";

export default defineEventHandler(async (event) => {
  const organizationId = getQuery(event).organizationId;
  if (typeof organizationId !== "string" || !organizationId) {
    throw createError({ statusCode: 400, statusMessage: "organizationId is required" });
  }
  await requireAdminAccess(event, organizationId);

  const rows = (await getTypedDirectus().request(
    (readItems as any)("hoa_join_requests", {
      filter: { organization: { _eq: organizationId }, status: { _eq: "pending" } },
      fields: [
        "id", "status", "unit_number", "member_type", "message", "date_created",
        { user: ["id", "email", "first_name", "last_name"] },
      ],
      sort: ["-date_created"],
      limit: -1,
    })
  )) as any[];
  return rows ?? [];
});
