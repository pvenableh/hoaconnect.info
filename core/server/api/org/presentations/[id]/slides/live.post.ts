/**
 * POST /api/org/presentations/:id/slides/live — { orgId, kind, ref }: a live
 * slide at the end of the deck (docs/spec-meeting-presentations.md, "Live
 * slides"). The poll kind: `ref` is a poll of THIS community, any status (a
 * draft's slide is left out of members' reads until it opens); another
 * community's poll, or none, is a 404. Admin, the `meetings` grant, or a
 * helper or committee holding it; 404 for a deck of another community;
 * refused past 200 slides. The slide stores the poll's id and no file.
 */
import { createItem } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { liveSlideBody, parsePresentationBody, presentationParam, readDeckSlides, requireOrgDeck, requirePresentationsWork, slideOut } from "#core/server/utils/presentation-access";
import { readOrgPoll } from "#core/server/utils/poll-tally";
import { MAX_SLIDES_PER_DECK } from "#core/shared/presentations/slides";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const id = presentationParam(event, "id");
  await requirePresentationsWork(event, orgId);
  const body = parsePresentationBody(liveSlideBody, raw);

  await requireOrgDeck(orgId, id);
  const poll = await readOrgPoll(orgId, body.ref);
  if (!poll) throw createError({ statusCode: 404, message: "Poll not found" });

  const slides = await readDeckSlides(orgId, id);
  if (slides.length >= MAX_SLIDES_PER_DECK) {
    throw createError({ statusCode: 400, message: `A presentation holds at most ${MAX_SLIDES_PER_DECK} slides.` });
  }
  const sort = slides.reduce((max, s) => Math.max(max, Number(s.sort) || 0), 0) + 1;
  const created: any = await getTypedDirectus().request(
    createItem("hoa_presentation_slides" as any, {
      presentation: id,
      organization: orgId,
      sort,
      kind: body.kind,
      file: null,
      width: null,
      height: null,
      alt_text: null,
      live_ref: poll.id,
    } as any)
  );
  return { slide: slideOut(created) };
});
