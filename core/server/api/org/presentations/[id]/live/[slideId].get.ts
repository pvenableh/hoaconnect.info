/**
 * GET /api/org/presentations/:id/live/:slideId?orgId= — a live slide's
 * current data (docs/spec-meeting-presentations.md, "Live slides").
 *
 * The poll kind: `{ kind, poll: { id, kind, title, status,
 * results_visibility, options, closes_at }, tally: { results, votesCast,
 * weightVoted, turnout, weighting }, viewer }`. The poll is a decision
 * (docs/spec-decisions.md): its options are its option rows (rich: summary,
 * tags, cost, first image) and it is counted by the shared decision result
 * (`decisionResult`, view.ts), a ballot by unit weight from its frozen list.
 * Only counts leave: the vote rows (which carry `user`) are read with the
 * app's token and reduced here to counts and whether the CALLER voted.
 *
 * Who gets counts is `livePollCountsSent`: a closed decision's result goes to
 * everyone; a ballot or an `after_close` poll sends turnout only until it
 * closes, presenter included, so Reveal shows nothing more; an `after_vote`
 * poll goes to whoever works meetings (held until revealed) and to a member
 * as the polls page showed them. A draft's slide is not in a member's deck,
 * so it is a 404 here too. A poll that no longer exists answers `poll: null`,
 * so one slide never breaks the deck.
 *
 * Who: whoever may read the deck (GET /presentations/:id's rule). Two reads:
 * the deck, the slide and its meetings with the caller's role context, then
 * the decision, its options and their files, its votes and its eligibility
 * list in one batch. The viewer asks once per tick (every 10 s, only while
 * the slide is on screen and the poll is open).
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { meetingViewerOf } from "#core/server/utils/meeting-audience";
import { deckAccess, getPresentationHats, liveSlideSpecs, livePollSpecs, meetingsByDeck, presentationParam, withReach } from "#core/server/utils/presentation-access";
import { decisionResult, resultsVisibilityOf, turnoutSentence } from "#core/shared/decisions/view";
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

  const result = decisionResult({ decision: row, options: read.options ?? [], votes: read.votes ?? [], eligible: read.eligible ?? [] });
  const options = result.options.map((o) => {
    // The first image of each option, from the junction rows read in the same batch.
    const image = (read.images ?? [])
      .filter((j: any) => String(typeof j?.hoa_poll_options_id === "object" ? j?.hoa_poll_options_id?.id : j?.hoa_poll_options_id) === optionRowId(read.options, o.key))
      .sort((a: any, b: any) => (Number(a?.sort) || 0) - (Number(b?.sort) || 0))[0];
    const fileId = typeof image?.directus_files_id === "object" ? image?.directus_files_id?.id : image?.directus_files_id;
    return { ...o, images: fileId ? [{ url: `/api/directus/assets/${fileId}` }] : [] };
  });
  const poll = livePollOf({ ...row, kind: result.kind, results_visibility: resultsVisibilityOf(row) }, options);
  // A draft is whoever runs polls' (visibleStatusesFor); its slide is left out of a member's deck.
  if (poll.status === "draft" && !access.canWork) throw createError({ statusCode: 404, message: "Slide not found" });

  const votes = read.votes ?? [];
  const me = String((session as any)?.user?.id ?? "");
  // A ballot's rows are units', not people's; whether a unit voted never changes what the slide sends before close.
  const voted = result.kind === "poll" && !!me && votes.some((v) => String(typeof v?.user === "string" ? v.user : (v?.user?.id ?? "")) === me);
  const viewer = { canWork: access.canWork, canVote, voted };
  const sent = livePollCountsSent(viewer, poll.status, poll.results_visibility);
  const { tally } = result;
  return {
    kind: "poll",
    poll,
    tally: {
      results: sent ? tally.options.map((r) => ({ optionId: r.key, label: r.label, count: r.votes, weight: r.weight })) : null,
      votesCast: result.kind === "ballot" ? tally.voted : tally.weightVoted,
      weightVoted: tally.weightVoted,
      turnout: turnoutSentence({
        kind: result.kind,
        voted: tally.voted,
        eligibleUnits: result.eligibleUnits,
        weightVoted: tally.weightVoted,
        eligibleWeight: result.eligibleWeight,
        weighting: result.weighting,
      }),
      weighting: result.weighting,
    },
    viewer,
  };
});

function optionRowId(rows: readonly any[] | undefined, key: string): string {
  return String((rows ?? []).find((r) => String(r?.key) === key)?.id ?? "");
}
