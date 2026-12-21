/**
 * POST /api/org/projects/:id/notes — { orgId, body, parentComment?,
 * attachments?, mentionedUsers? }: post an internal note on a project, for
 * someone working projects whom Directus treats as a plain member. Behind
 * requireProjectNotes; core/server/utils/internal-notes.ts writes it.
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { postInternalNote } from "#core/server/utils/internal-notes";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const note = await postInternalNote(event, orgId, { collection: "hoa_projects", id }, raw, () => requireProjectNotes(event, orgId, id));
  return { note };
});
