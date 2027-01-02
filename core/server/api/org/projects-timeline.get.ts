import { readItems } from "@directus/sdk";
import { projectRowsWithAccess, projectTimelineSpecs, residentProjects, stepKindField } from "#core/server/utils/project-reads";

/**
 * All projects for an org with the timeline data the org-wide view needs:
 * dates, colour, parent_event (for subway-map branches) and each project's
 * events (date/end/milestone/approval). Elevated callers see everything;
 * members see only member_visible projects (budget stripped — not returned
 * here anyway), without payment and notice steps unless they hold a board seat.
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = String(query.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  // Signed out is refused before anything is read.
  await requireAuthenticatedUser(event);

  // Both lists and the caller's standing in one request (project-reads.ts);
  // the access check picks the list, and a refused caller gets neither.
  const batched = await projectRowsWithAccess(event, orgId, projectTimelineSpecs(orgId));
  if (batched) return batched.access.elevated ? batched.rows.pr_all : residentProjects(event, orgId, batched.rows.pr_visible);

  // The batch failed: read as before.
  const access = await getProjectAccess(event, orgId);
  const directus = getTypedDirectus();

  const filter: Record<string, any> = { organization: { _eq: orgId } };
  if (!access.elevated) filter.member_visible = { _eq: true };

  const rows = await directus.request(
    readItems("hoa_projects", {
      filter,
      fields: [
        "id", "status", "title", "color", "icon",
        "start_date", "due_date", "completion_date", "member_visible",
        { team: ["id", "name", "color"] },
        { parent_project: ["id", "title", "member_visible"] },
        { parent_event: ["id", "title", ...stepKindField(), { project: ["id", "member_visible"] }] },
        {
          events: [
            "id", "status", "title", "type", "event_date", "end_date",
            "duration_days", "is_milestone", "approval", "sort", ...stepKindField(),
          ],
        },
      ],
      sort: ["sort", "start_date"],
      limit: 300,
    })
  );

  const list = (rows || []) as Record<string, any>[];
  return access.elevated ? list : residentProjects(event, orgId, list);
});
