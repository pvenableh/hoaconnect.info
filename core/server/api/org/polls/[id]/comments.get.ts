/**
 * GET /api/org/polls/:id/comments?orgId=…|slug=… — the thread on one decision
 * (docs/spec-decisions.md, "Pages"). A decision the caller may not see (a
 * draft for a member, an audience that does not reach them, another
 * community's) is a 404. The role context, the decision and its comments are
 * ONE Directus request; who sees which comment is `decisionCommentsFor`.
 */
import { isOptionQuestionRow } from "#core/shared/decisions/questions";
import { decisionCommentsFor, decisionCommentsSpec, readDecisionThread } from "#core/server/utils/decision-comments";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: query.orgId, slug: query.slug });
  const { viewer, userId, rows } = await readDecisionThread(event, orgId, pollId, {
    comments: decisionCommentsSpec(orgId, pollId),
  });
  const thread = (rows.comments ?? []).filter((c) => !isOptionQuestionRow(c));
  return { comments: decisionCommentsFor(thread, viewer, userId) };
});
