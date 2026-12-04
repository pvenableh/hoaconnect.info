/**
 * DELETE /api/org/polls/:id/vote?orgId=…|slug=… — withdraw the caller's vote
 * on a poll (docs/spec-decisions.md, "Routes"). Logged. A ballot vote cannot
 * be withdrawn: a unit that has voted counts toward turnout, and any of its
 * owners may change the choice instead.
 */
import { decideWithdraw } from "#core/shared/decisions/access";
import { decisionView } from "#core/shared/decisions/view";
import { refId } from "#core/shared/decisions/records";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: query.orgId, slug: query.slug });
  const now = new Date();
  const loaded = await loadDecision(event, orgId, pollId, now);
  const { view, viewer, caller, rows } = loaded;

  if (view.kind === "ballot") {
    throw createError({ statusCode: 409, statusMessage: "A unit's vote on a ballot can be changed but not withdrawn." });
  }
  const mine = rows.votes.filter((v) => refId(v.user) === loaded.userId);
  const decided = decideWithdraw(rows.decision, viewer, mine.length > 0, now);
  if ("reason" in decided) {
    if (decided.reason === "no_vote") throw createError({ statusCode: 409, statusMessage: "You have not voted on this poll." });
    throw refused(decided.reason);
  }
  if (!caller.memberId) throw refused("inactive");

  await writePollVote({ orgId, pollId, memberId: caller.memberId, userId: loaded.userId, allowMultiple: view.allow_multiple, mine, optionIds: [], now });
  await appendVoteLog({ orgId, pollId, unitId: null, memberId: caller.memberId, action: "withdrawn", optionIds: [], at: now });
  return { action: "withdrawn", decision: decisionView({ ...rows, votes: rows.votes.filter((v) => !mine.includes(v)) }, caller) };
});
