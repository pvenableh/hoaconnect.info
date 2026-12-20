/**
 * GET /api/org/polls/:id?orgId=…|slug=… — one decision for the caller
 * (docs/spec-decisions.md, "Routes"): its options, the caller's own vote (a
 * poll) or their units' votes with who cast them and the change log (a
 * ballot), and results as visibility allows. Never a name against a choice
 * for anyone else: `decisionView` decides, from rows read in one request with
 * the caller's role context. `idea` is the idea it was put from, `{ id,
 * title }` (docs/spec-ideas.md: "From an idea"), read in the same request: a
 * hidden idea only for whoever runs decisions and its author; else null.
 * `track` is what this caller may know of its track (core/shared/track/facts.ts),
 * read in that request too. `costShare` is an owner's part of an option's cost
 * (core/shared/decisions/cost-share.ts), else null.
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: query.orgId, slug: query.slug });
  const loaded = await loadDecision(event, orgId, pollId, new Date(), { withIdea: true });
  return {
    decision: loaded.view,
    costShare: loaded.costShare,
    questions: loaded.questions,
    viewer: { canManage: loaded.viewer.runs, canVote: loaded.view.you.canVote, viaGrant: loaded.viaGrant },
    idea: loaded.idea,
    track: loaded.track,
  };
});
