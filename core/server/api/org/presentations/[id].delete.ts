/**
 * DELETE /api/org/presentations/:id?orgId= — delete a deck, its slides and
 * their image files. Admin, the `meetings` grant, or a helper or committee
 * holding it; 404 for a deck of another community. The meetings it was on
 * stay; only the attachment goes (the junction cascades).
 */
import { deleteItem, deleteItems } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { presentationParam, readDeckSlides, removeSlideFiles, requireOrgDeck, requirePresentationsWork } from "#core/server/utils/presentation-access";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = requireOrgId(getQuery(event).orgId);
  const id = presentationParam(event, "id");
  await requirePresentationsWork(event, orgId);
  await requireOrgDeck(orgId, id);

  const slides = await readDeckSlides(orgId, id);
  const directus = getTypedDirectus();
  // Slides first, so no slide names a file by the time it is removed.
  if (slides.length) await directus.request((deleteItems as any)("hoa_presentation_slides", slides.map((s) => s.id)));
  await directus.request(deleteItem("hoa_presentations" as any, id));
  await removeSlideFiles(orgId, slides.map((s) => s.file));
  return { deleted: id };
});
