import { createProject } from "#core/server/utils/project-create";
import { requirePhaseParent } from "#core/server/utils/project-phases";

/**
 * Create a project. Admin / PM-projects may create any; a team LEAD may
 * create projects owned by their team (the team field is forced to a team
 * they lead). The link checks and the write are project-create.ts's, shared
 * with an approved idea starting a project (POST /api/org/ideas/:id/project).
 */
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const orgId = String(body?.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const title = String(body?.title || "").trim();
  if (!title) throw createError({ statusCode: 400, message: "title is required" });

  const access = await getProjectAccess(event, orgId);
  const team = body.team ? String(body.team) : null;
  if (!access.canWriteAll) {
    // Team leads may only create projects under a team they lead.
    if (!team || !access.leadTeamIds.includes(team)) {
      throw createError({ statusCode: 403, message: "Not authorized to create projects" });
    }
    // A phase changes its project's totals, so a lead adds one only to a project they run.
    if (body.parent_project) await requirePhaseParent(orgId, String(body.parent_project), null, access);
  }

  return createProject(orgId, { ...body, title, team }, access.userId);
});
