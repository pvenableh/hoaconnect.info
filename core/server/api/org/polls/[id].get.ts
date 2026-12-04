/**
 * GET /api/org/polls/:id?orgId=…|slug=… — one decision for the caller
 * (docs/spec-decisions.md, "Routes"): its options, the caller's own vote (a
 * poll) or their units' votes with who cast them and the change log (a
 * ballot), and results as visibility allows. Never a name against a choice
 * for anyone else: `decisionView` decides, from rows read in one request with
 * the caller's role context.
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: query.orgId, slug: query.slug });
  const loaded = await loadDecision(event, orgId, pollId);
  return {
    decision: loaded.view,
    viewer: { canManage: loaded.viewer.runs, canVote: loaded.view.you.canVote, viaGrant: loaded.viaGrant },
  };
});
