/**
 * GET /api/org/board-approvals?orgId|slug&decision= | &idea= — the approval of a
 * decision or an idea, and for a decision what the panel states
 * (docs/spec-decision-track.md, slice 1): the outcome, the motion to ask and
 * the options, for a motion written by hand when none was chosen.
 */
import { approvalOut, approvalsSpec, handoffOf, handoffSpecs } from "#core/server/utils/board-approvals";
import { approvalOrgId, readApprovalsAs } from "#core/server/utils/board-approval-reads";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await approvalOrgId({ orgId: query.orgId, slug: query.slug });
  const pollId = String(query.decision ?? "").trim();
  const ideaId = String(query.idea ?? "").trim();
  if (!pollId && !ideaId) throw createError({ statusCode: 400, statusMessage: "A decision or an idea is required." });

  const { viewer, rows } = await readApprovalsAs(event, orgId, {
    ...(pollId ? handoffSpecs(orgId, pollId) : {}),
    approvals: approvalsSpec(orgId, pollId ? { decision: { _eq: pollId } } : { idea: { _eq: ideaId } }),
  });
  const handoff = pollId ? handoffOf(rows) : null;
  if (pollId && !handoff) throw createError({ statusCode: 404, statusMessage: "No such decision in this community." });
  const approval = approvalOut(rows.approvals?.[0]);

  return {
    approval,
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
    },
  };
});
