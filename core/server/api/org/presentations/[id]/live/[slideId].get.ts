/**
 * GET /api/org/presentations/:id/live/:slideId?orgId= — a live slide's
 * current data (docs/spec-meeting-presentations.md, "Live slides").
 *
 * The poll kind: `{ kind, poll: { id, title, status, options, closes_at },
 * tally: { results, votesCast }, viewer }`, counted by poll-tally.ts. Only
 * counts leave: the vote rows (which carry `user`) are read with the app's
 * token and reduced here to counts and whether the CALLER voted.
 *
 * Who: whoever may read the deck (GET /presentations/:id's rule). Whoever
 * works meetings gets the counts and the viewer holds them until revealed; a
 * member gets what the polls page shows them (livePollCountsSent). A draft
 * poll's slide is not in a member's deck, so it is a 404 here too. A poll that
 * no longer exists answers `poll: null`, so one slide never breaks the deck.
 *
 * Two reads: the deck, the slide and its meetings with the caller's role
 * context, then the poll and its votes in one batch. The viewer asks once per
 * tick (every 10 s, only while the slide is on screen and the poll is open).
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { meetingViewerOf } from "#core/server/utils/meeting-audience";
import { deckAccess, getPresentationHats, liveSlideSpecs, livePollSpecs, meetingsByDeck, presentationParam, withReach } from "#core/server/utils/presentation-access";
import { tallyVotes } from "#core/server/utils/poll-tally";
import { livePollCountsSent, livePollOf, type LivePollRead } from "#core/shared/presentations/live-poll";

export default defineEventHandler(async (event): Promise<LivePollRead> => {
  const orgId = requireOrgId(getQuery(event).orgId);
  const id = presentationParam(event, "id");
  const slideId = presentationParam(event, "slideId");
  const session = await requireUserSession(event);
  const { context, rows } = await getRoleContextWith(event, orgId, liveSlideSpecs(orgId, id, slideId));
  const hats = await getPresentationHats(event, orgId);
  if (!hats.isAdmin && !hats.isMember && !hats.hasMeetingsGrant && !hats.helpsMeetings) {
    throw createError({ statusCode: 403, message: "This community's presentations are for its members." });
  }

  const deck = rows.deck?.[0];
  if (!deck) throw createError({ statusCode: 404, message: "Presentation not found" });
  const meetings = withReach(meetingsByDeck(rows.links, orgId).get(String(deck.id)) ?? [], meetingViewerOf(context));
  const access = deckAccess(hats, deck, meetings);
  if (!access.canView) throw createError({ statusCode: 404, message: "Presentation not found" });

  const slide = rows.slide?.[0];
  if (!slide || slide.kind !== "poll" || !slide.live_ref) throw createError({ statusCode: 404, message: "Slide not found" });

  const read = await readItemsBatch(livePollSpecs(orgId, String(slide.live_ref)));
  const row = read.poll?.[0];
  const canVote = hats.isMember;
  if (!row) return { kind: "poll", poll: null, tally: null, viewer: { canWork: access.canWork, canVote, voted: false } };

  const poll = livePollOf(row);
  // A draft is whoever runs polls' (visibleStatusesFor); its slide is left out of a member's deck.
  if (poll.status === "draft" && !access.canWork) throw createError({ statusCode: 404, message: "Slide not found" });

  const votes = read.votes ?? [];
  const me = String((session as any)?.user?.id ?? "");
  const voted = !!me && votes.some((v) => String(typeof v?.user === "string" ? v.user : (v?.user?.id ?? "")) === me);
  const viewer = { canWork: access.canWork, canVote, voted };
  const tally = tallyVotes(poll, votes);
  return {
    kind: "poll",
    poll,
    tally: {
      results: livePollCountsSent(viewer, poll.status) ? tally.results.map((r) => ({ optionId: r.optionId, label: r.label, count: r.count })) : null,
      votesCast: tally.votesCast,
    },
    viewer,
  };
});
