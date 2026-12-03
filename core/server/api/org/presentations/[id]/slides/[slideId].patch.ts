/**
 * PATCH /api/org/presentations/:id/slides/:slideId — { orgId, alt_text }: a
 * slide's alt text (2000 characters at most; blank clears it). Admin, the
 * `meetings` grant, or a helper or committee holding it; 404 for a deck or a
 * slide of another community, or a slide of another deck.
 */
import { updateItem } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { altTextBody, parsePresentationBody, presentationParam, requireDeckSlide, requirePresentationsWork, slideOut } from "#core/server/utils/presentation-access";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const id = presentationParam(event, "id");
  const slideId = presentationParam(event, "slideId");
  await requirePresentationsWork(event, orgId);
  const body = parsePresentationBody(altTextBody, raw);
  const slide = await requireDeckSlide(orgId, id, slideId);
  const alt_text = body.alt_text || null;
  await getTypedDirectus().request(updateItem("hoa_presentation_slides" as any, slideId, { alt_text } as any));
  return { slide: slideOut({ ...slide, alt_text }) };
});
