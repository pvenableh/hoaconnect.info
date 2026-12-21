/**
 * GET /api/org/projects/:id/notes?orgId= — a project's internal notes, for the
 * Discussion tab of someone working projects as a helper or committee member.
 * Directus reads them as a plain member and leaves internal notes out; this
 * reads them with the app's token. Whoever works projects
 * (requireProjectNotes), as mayReadComment has it; 404 for another community's.
 */
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { requireOrgId } from "#core/server/utils/area-reads";
import { internalNotesSpec } from "#core/server/utils/area-requests";

export default defineEventHandler(async (event) => {
  const orgId = requireOrgId(getQuery(event).orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  await requireProjectNotes(event, orgId, id);
  const { notes } = await readItemsBatch({ notes: internalNotesSpec(orgId, id, "hoa_projects") });
  return { notes: notes ?? [] };
});
