import { readStepPeople } from "#core/server/utils/step-people";

/**
 * GET /api/org/projects/step-people?orgId=&project=: the members with a login,
 * and which of a project's steps each can open, for "Tell" in the step sheet
 * and the paper wizard. Leave `project` out for one the caller is about to
 * make. Whoever may use the wizard on it may ask (requirePaperWizard).
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = String(query.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  if (!query.project) {
    const { userId } = await requirePaperWizard(event, orgId);
    return { people: await readStepPeople(orgId, userId) };
  }
  // Refused before anything is said of the project.
  await getProjectAccess(event, orgId);
  const meta = await getProjectMeta(String(query.project));
  if (meta.organization !== orgId) throw createError({ statusCode: 404, message: "Project not found" });
  await requirePaperWizard(event, orgId, { team: meta.team });
  return { people: await readStepPeople(orgId, meta.created_by) };
});
