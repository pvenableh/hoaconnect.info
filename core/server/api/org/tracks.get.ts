/**
 * GET /api/org/tracks?orgId=…|slug=… — every track not yet finished, as this
 * caller may know it (docs/spec-decision-track.md, "Slice 3": "Where things
 * stand"). One request: the role context, the community's ideas, decisions
 * with their options and votes, and board approvals.
 *
 * What leaves is core/shared/track/facts.ts's answer: no vote, no name against
 * a choice, nothing about a record the caller may not see.
 */
import { DECISION_FIELDS, decisionListSpecs, decisionOrgId, rowsForDecision } from "#core/server/utils/decision-reads";
import { meetingViewerOf } from "#core/server/utils/meeting-audience";
import { TRACK_IDEA_FIELDS, trackApprovalsSpec } from "#core/server/utils/track-reads";
import { decisionViewerOf } from "#core/shared/decisions/access";
import { DECISION_STATUSES } from "#core/shared/decisions/records";
import { decisionView } from "#core/shared/decisions/view";
import { canSeeIdeas, ideaViewerOf } from "#core/shared/ideas/access";
import { openTracks } from "#core/shared/track/facts";
import type { BatchSpec } from "#core/server/utils/directus-graphql";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await decisionOrgId({ orgId: query.orgId, slug: query.slug });
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const org = { _eq: orgId };
  const { dec_options, dec_votes, dec_eligible } = decisionListSpecs(userId, DECISION_STATUSES, org);
  const specs: Record<string, BatchSpec> = {
    trk_ideas: { collection: "hoa_ideas", filter: { organization: org }, fields: [...TRACK_IDEA_FIELDS], sort: ["-date_created"], limit: 200 },
    // Every decision, as its options and votes are: a decision left out would put the idea it came from back at Idea.
    trk_polls: { collection: "hoa_polls", filter: { organization: org, status: { _in: [...DECISION_STATUSES] } }, fields: [...DECISION_FIELDS], sort: ["-date_created"], limit: -1 },
    dec_options: dec_options!,
    dec_votes: dec_votes!,
    dec_eligible: dec_eligible!,
    trk_approvals: { ...trackApprovalsSpec(orgId), limit: -1 },
  };
  const { context, rows } = await getRoleContextWith(event, orgId, specs);
  const viewer = decisionViewerOf(context);
  const ideas = ideaViewerOf(context, userId);
  if (!canSeeIdeas(ideas)) {
    throw createError({ statusCode: 403, statusMessage: "This community's decisions are for its members." });
  }

  const read = rows as Record<string, any[]>;
  const caller = { viewer, userId: userId || null, memberId: context.membershipId ?? null, links: [], now: new Date() };
  const decisions = (read.trk_polls ?? []).map((poll) => ({ row: poll, view: decisionView(rowsForDecision(poll, read), caller) }));
  return {
    tracks: openTracks(
      { ideas: read.trk_ideas ?? [], decisions, approvals: read.trk_approvals ?? [] },
      { runs: ideas.runs, userId: userId || null, seesProjects: ideas.runs, meetings: meetingViewerOf(context) }
    ),
  };
});
