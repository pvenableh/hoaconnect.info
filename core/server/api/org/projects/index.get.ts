import { readItems } from "@directus/sdk";
import { ownListRows, projectListSpecs, projectRowsWithAccess, residentProjects, stepKindField } from "#core/server/utils/project-reads";

/**
 * List projects for an org.
 *   - Elevated callers (admin / PM-projects / team members) see everything
 *     including budget fields.
 *   - Members see only member_visible projects, budget fields stripped, and
 *     nothing of a hidden phase or parent, nor of a payment or notice step
 *     (core/shared/projects/phases.ts).
 *     A board seat is told those steps too, and is also listed the hidden
 *     projects they made.
 * Optional filters: status, team, parent ("none" = top-level only).
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = String(query.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  // Signed out is refused before anything is read.
  const { userId } = await requireAuthenticatedUser(event);
  const withoutMaker = (r: Record<string, any>) => stripBudgetFields(r, ["user_created"]);

  // The list (both ways: every project, and the member-visible ones) and the
  // caller's standing, in one request (project-reads.ts). The access check
  // decides which list comes back, and a refused caller gets neither.
  const batched = await projectRowsWithAccess(event, orgId, projectListSpecs(orgId, query, userId));
  if (batched) {
    const { access, rows } = batched;
    if (access.elevated) return (rows.pr_all as Record<string, any>[]).map(withoutMaker);
    const shown = await ownListRows(event, orgId, rows.pr_visible, userId);
    return (await residentProjects(event, orgId, shown, query.parent)).map((r) => stripBudgetFields(r, PROJECT_BUDGET_FIELDS));
  }

  // The batch failed: read as before.
  const access = await getProjectAccess(event, orgId);
  const directus = getTypedDirectus();

  const filter: Record<string, any> = { organization: { _eq: orgId } };
  if (query.status) filter.status = { _eq: String(query.status) };
  if (query.team) filter.team = { _eq: String(query.team) };
  if (query.parent === "none" && access.elevated) filter.parent_project = { _null: true };
  else if (query.parent && query.parent !== "none") filter.parent_project = { _eq: String(query.parent) };
  if (!access.elevated) filter._or = [{ member_visible: { _eq: true } }, { user_created: { _eq: userId } }];

  const rows = await directus.request(
    readItems("hoa_projects", {
      filter,
      // Directus SDK v20 rejects dotted query strings — nested object form.
      fields: [
        "id", "status", "title", "description",
        { team: ["id", "name", "color"] },
        { parent_project: ["id", "title", "member_visible"] },
        { parent_event: ["id", "title", ...stepKindField(), { project: ["id", "member_visible"] }] },
        "start_date", "due_date", "completion_date", "color", "icon", "member_visible",
        "budget_amount", "actual_spend", "sort", "date_created", "date_updated", "user_created",
        { assigned_to: [{ directus_users_id: ["id", "first_name", "last_name", "avatar"] }] },
        { events: ["id", "status", "is_milestone", "event_date", ...stepKindField()] },
        { children: ["id", "title", "status", "member_visible"] },
        { requests: ["id"] },
        { tasks: ["id", "status"] },
      ],
      sort: ["sort", "-date_updated"],
      limit: 200,
    })
  );

  const list = (rows || []) as Record<string, any>[];
  if (access.elevated) return list.map(withoutMaker);
  const shown = await ownListRows(event, orgId, list, userId);
  return (await residentProjects(event, orgId, shown, query.parent)).map((r) => stripBudgetFields(r, PROJECT_BUDGET_FIELDS));
});
