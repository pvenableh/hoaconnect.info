/**
 * POST /api/org/inquiries/:id/notes — { orgId, body, parentComment?,
 * attachments?, mentionedUsers? }: post an internal note on a request
 * (docs/spec-delegation.md), behind the request's gate (readAreaRequest);
 * core/server/utils/internal-notes.ts writes it. The page announces the note
 * as it announces any comment, which tells staff only.
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { readAreaRequest } from "#core/server/utils/area-requests";
import { postInternalNote } from "#core/server/utils/internal-notes";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const note = await postInternalNote(event, orgId, { collection: "hoa_requests", id }, raw, () => readAreaRequest(event, orgId, id));
  return { note };
});
