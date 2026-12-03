/**
 * PATCH /api/org/presentations/:id — { orgId, title?, description?, status?,
 * show_before_meeting? }: edit a deck. Admin, the `meetings` grant, or a
 * helper or committee holding it; 404 for a deck of another community. The
 * organization never changes. A deck with no slides is not published.
 */
import { updateItem } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { deckOut, deckPatchBody, parsePresentationBody, presentationParam, readDeckSlides, requireOrgDeck, requirePresentationsWork } from "#core/server/utils/presentation-access";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const id = presentationParam(event, "id");
  await requirePresentationsWork(event, orgId);
  const body = parsePresentationBody(deckPatchBody, raw);
  const deck = await requireOrgDeck(orgId, id);
  if (body.status === "published" && deck.status !== "published" && !(await readDeckSlides(orgId, id)).length) {
    throw createError({ statusCode: 400, message: "Add a slide before publishing" });
  }

  const patch: Record<string, unknown> = {};
  if (body.title !== undefined) patch.title = body.title;
  if (body.description !== undefined) patch.description = body.description || null;
  if (body.status !== undefined) patch.status = body.status;
  if (body.show_before_meeting !== undefined) patch.show_before_meeting = body.show_before_meeting;
  await getTypedDirectus().request(updateItem("hoa_presentations" as any, id, patch as any));
  return { presentation: deckOut({ ...deck, ...patch }) };
});
