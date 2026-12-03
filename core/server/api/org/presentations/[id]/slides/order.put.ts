/**
 * PUT /api/org/presentations/:id/slides/order — { orgId, ids }: the deck's
 * slides, all of them, in their new order. Refused unless it names exactly
 * the deck's slides, once each (isValidSlideOrder). Only the slides whose
 * place changed are written, in one request. Admin, the `meetings` grant, or
 * a helper or committee holding it; 404 for a deck of another community.
 */
import * as sdk from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { presentationParam, readDeckSlides, requireOrgDeck, requirePresentationsWork } from "#core/server/utils/presentation-access";
import { isValidSlideOrder } from "#core/shared/presentations/slides";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const id = presentationParam(event, "id");
  await requirePresentationsWork(event, orgId);
  await requireOrgDeck(orgId, id);

  const slides = await readDeckSlides(orgId, id);
  const ids: unknown = raw?.ids;
  if (!isValidSlideOrder(ids, slides.map((s) => String(s.id)))) {
    throw createError({ statusCode: 400, message: "The order has to name every slide of this presentation, once each." });
  }

  const current = new Map(slides.map((s) => [String(s.id), Number(s.sort)]));
  const moved = ids.map((slideId, i) => ({ id: slideId, sort: i + 1 })).filter((s) => current.get(s.id) !== s.sort);
  if (moved.length) await getTypedDirectus().request((sdk as any).updateItemsBatch("hoa_presentation_slides", moved));
  return { ids };
});
