/**
 * GET /api/org/meetings/mine?orgId= — the published meetings of the community
 * that reach the caller (docs/spec-meeting-audience.md), newest first, with
 * what the member meetings page, the feed and the home's Up next show.
 *
 * A meeting whose audience does not include the caller is left out, as an
 * unpublished one is; a board seat and whoever works meetings get every
 * published meeting. The caller's role context and the meetings are ONE
 * Directus request, and the audience is applied before anything is returned.
 *
 * `&with=presentations` (the member meetings page) adds each meeting's decks,
 * `presentations: [{ id, title, status, slideCount }]`, read in the same
 * batch (docs/spec-meeting-presentations.md): a member gets a deck under a
 * meeting only when that meeting opens it to them (meetingDecksFor); whoever
 * works meetings gets every deck on it, drafts included. The feed and home do
 * not ask, and pay nothing for it.
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import type { ReadSpec } from "#core/server/utils/directus-graphql";
import { memberMeetingOut, publishedMeetingsSpec, readMeetingCaller, visibleMeetings } from "#core/server/utils/meeting-audience";
import { getPresentationHats, memberDeckRows, memberMeetingDeckSpecs, slideCountsOf } from "#core/server/utils/presentation-access";
import { meetingDecksFor } from "#core/shared/presentations/meeting-decks";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = requireOrgId(query.orgId);
  const withDecks = query.with === "presentations";
  const specs: Record<string, ReadSpec> = { meetings: publishedMeetingsSpec(orgId), ...(withDecks ? memberMeetingDeckSpecs(orgId) : {}) };
  const { viewer, rows } = await readMeetingCaller(event, orgId, specs);
  const meetings = visibleMeetings(rows.meetings ?? [], viewer).map(memberMeetingOut);
  if (!withDecks) return { meetings };

  // Membership comes from the access snapshot the batch above already read.
  const hats = await getPresentationHats(event, orgId);
  const decks = meetingDecksFor(
    memberDeckRows(rows.deckLinks ?? [], viewer),
    { works: viewer.works, isMember: hats.isMember },
    slideCountsOf(rows.deckSlides ?? []),
    new Date()
  );
  return { meetings: meetings.map((m: any) => ({ ...m, presentations: decks[String(m.id)] ?? [] })) };
});
