/**
 * GET /api/org/presentations/:id?orgId= — the deck and its slides in order.
 *
 * Whoever works meetings reads any deck of the community. An active member
 * reads it when they may view it (published, on a published meeting that has
 * started or with `show_before_meeting` on): until then it is a 404, as a
 * draft is, and so is a deck of another community. A member's read leaves out
 * a slide whose poll is still a draft, and the meetings that are not published.
 * One request with the caller's access snapshot.
 */
import { readBeforeGate, requireOrgId } from "#core/server/utils/area-reads";
import {
  deckAccess,
  deckOut,
  deckSpecs,
  draftPollSlideIds,
  getPresentationHats,
  meetingsByDeck,
  presentationParam,
  slidesOut,
} from "#core/server/utils/presentation-access";

export default defineEventHandler(async (event) => {
  const orgId = requireOrgId(getQuery(event).orgId);
  const id = presentationParam(event, "id");
  const read = await readBeforeGate(event, orgId, deckSpecs(orgId, id));
  const hats = await getPresentationHats(event, orgId);
  if (!hats.isAdmin && !hats.isMember && !hats.hasMeetingsGrant && !hats.helpsMeetings) {
    throw createError({ statusCode: 403, message: "This community's presentations are for its members." });
  }

  const rows = await read.rows();
  const deck = rows.deck?.[0];
  const notFound = () => createError({ statusCode: 404, message: "Presentation not found" });
  if (!deck) throw notFound();

  const meetings = meetingsByDeck(rows.links, orgId).get(String(deck.id)) ?? [];
  const access = deckAccess(hats, deck, meetings);
  if (!access.canView) throw notFound();

  let slides = slidesOut(rows.slides);
  if (!access.canWork) {
    const hidden = await draftPollSlideIds(orgId, slides);
    slides = slides.filter((s) => !hidden.has(s.id));
  }
  return {
    presentation: { ...deckOut(deck), meetings: access.canWork ? meetings : meetings.filter((m) => m.is_published) },
    slides,
    canWork: access.canWork,
  };
});
