/**
 * DELETE /api/org/presentations/:id/slides/:slideId?orgId= — delete a slide
 * and its image file. Admin, the `meetings` grant, or a helper or committee
 * holding it; 404 for a deck or a slide of another community, or a slide of
 * another deck.
 */
import { deleteItem } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { presentationParam, removeSlideFiles, requireDeckSlide, requirePresentationsWork } from "#core/server/utils/presentation-access";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = requireOrgId(getQuery(event).orgId);
  const id = presentationParam(event, "id");
  const slideId = presentationParam(event, "slideId");
  await requirePresentationsWork(event, orgId);
  const slide = await requireDeckSlide(orgId, id, slideId);
  await getTypedDirectus().request(deleteItem("hoa_presentation_slides" as any, slideId));
  await removeSlideFiles(orgId, [slide.file]);
  return { deleted: slideId };
});
