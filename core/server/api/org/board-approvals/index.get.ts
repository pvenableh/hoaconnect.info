/**
 * GET /api/org/board-approvals?orgId|slug&decision= | &idea= — the approval of a
 * decision or an idea, and for a decision what the panel states
 * (docs/spec-decision-track.md, slice 1): the outcome, the motion to ask and
 * the options, for a motion written by hand when none was chosen.
 */
import { approvalsSpec, handoffOf, handoffSpecs } from "#core/server/utils/board-approvals";
import { approvalOrgId, readApprovalsAs } from "#core/server/utils/board-approval-reads";
import { approvalAnswer, minutesLink } from "#core/server/utils/board-approval-view";
import { currentSeats, namedVotes, seatsSpec, VOTES } from "#core/server/utils/board-approval-votes";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await approvalOrgId({ orgId: query.orgId, slug: query.slug });
  const pollId = String(query.decision ?? "").trim();
  const ideaId = String(query.idea ?? "").trim();
  if (!pollId && !ideaId) throw createError({ statusCode: 400, statusMessage: "A decision or an idea is required." });

  const owner = pollId ? { decision: { _eq: pollId } } : { idea: { _eq: ideaId } };
  const { userId, viewer, rows } = await readApprovalsAs(event, orgId, {
    ...(pollId ? handoffSpecs(orgId, pollId) : {}),
    approvals: approvalsSpec(orgId, owner),
    // The seats and the named votes ride in the same batch: a sign-off has none, a vote shows them.
    seats: seatsSpec(orgId),
    votes: { collection: VOTES, filter: { organization: { _eq: orgId }, approval: owner }, fields: ["id", "approval", "member.id", "member.first_name", "member.last_name", "vote"], limit: -1 },
  });
  const handoff = pollId ? handoffOf(rows) : null;
  if (pollId && !handoff) throw createError({ statusCode: 404, statusMessage: "No such decision in this community." });
  const row = rows.approvals?.[0] ?? null;
  const answer = row
    ? approvalAnswer(
        row,
        { seats: currentSeats(rows.seats), votes: namedVotes((rows.votes ?? []).filter((v: any) => String(v.approval?.id ?? v.approval) === String(row.id))), userId, viewer },
        null
      )
    : null;
  const approval = answer?.approval ?? null;
  const minutes = approval ? await minutesLink(orgId, approval) : null;

  return {
    approval,
    // Slice 2: the named votes, every seat and whether it has voted, and the posted minutes' link.
    seats: answer?.seats ?? [],
    votes: answer?.votes ?? [],
    myVote: answer?.myVote ?? null,
    standing: answer?.standing ?? null,
    minutes,
    decision: handoff
      ? {
          closed: handoff.closed,
          outcome: handoff.outcome,
          sentence: handoff.sentence,
          chosenKey: handoff.chosenKey,
          options: handoff.options,
        }
      : null,
    can: {
      decide: viewer.decides,
      startProject: viewer.projectWrite && approval?.status === "passed" && !approval.project,
      projectWrite: viewer.projectWrite,
      vote: answer?.can.vote ?? false,
      voting: answer?.can.voting ?? false,
      runMeeting: answer?.can.runMeeting ?? false,
    },
  };
});
