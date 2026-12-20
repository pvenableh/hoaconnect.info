/**
 * GET /api/org/meetings/:id/motions?orgId|slug — the board motions on a meeting,
 * with their results and the links the meeting page draws (docs/spec-decision-track.md,
 * slice 2, "From the meeting to the work"): each motion's status and counts,
 * the decision and the project it started, and the roll call by name once a vote
 * has closed. `minutes` says whether the meeting's minutes are posted, so the page can link them.
 * Whoever may see board approvals (the board, whoever runs decisions, projects or meetings).
 */
import { approvalOut, approvalsSpec } from "#core/server/utils/board-approvals";
import { approvalOrgId, readApprovalsAs } from "#core/server/utils/board-approval-reads";
import { currentSeats, namedVotes, seatsSpec, VOTES } from "#core/server/utils/board-approval-votes";
import { minutesLink } from "#core/server/utils/board-approval-view";
import { boardOutcome } from "#core/shared/track/board-rule";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await approvalOrgId({ orgId: query.orgId, slug: query.slug });
  const meetingId = String(getRouterParam(event, "id") ?? "").trim();
  if (!meetingId) throw createError({ statusCode: 400, statusMessage: "id is required" });
  const { rows } = await readApprovalsAs(event, orgId, {
    approvals: { ...approvalsSpec(orgId, { meeting: { _eq: meetingId } }), sort: ["date_created"], limit: 100 },
    seats: seatsSpec(orgId),
    votes: { collection: VOTES, filter: { organization: { _eq: orgId }, approval: { meeting: { _eq: meetingId } } }, fields: ["id", "approval", "member.id", "member.first_name", "member.last_name", "vote"], limit: -1 },
  });
  const seats = currentSeats(rows.seats);
  const byApproval = new Map<string, any[]>();
  for (const v of rows.votes ?? []) {
    const key = String(v.approval?.id ?? v.approval ?? "");
    byApproval.set(key, [...(byApproval.get(key) ?? []), v]);
  }
  const motions = (rows.approvals ?? []).map((row: any) => {
    const approval = approvalOut(row)!;
    const named = namedVotes(byApproval.get(approval.id));
    // A decided vote reads by who voted, even if their seat has ended since.
    const decided = approval.status === "passed" || approval.status === "failed";
    const seatsFor = decided ? [...seats, ...named.filter((v) => v.name && !seats.some((s) => s.memberId === v.memberId)).map((v) => ({ memberId: v.memberId, name: v.name!, office: null, userId: null }))] : seats;
    const roll = approval.method === "sign_off" ? null : boardOutcome({ method: approval.method === "board_vote" ? "board_vote" : "meeting_vote", seats: seatsFor, votes: named });
    return {
      approval,
      roll: roll ? { sentence: roll.sentence, yes: roll.yesNames, no: roll.noNames, abstain: roll.abstainNames, notVoting: roll.notVoting } : null,
      decision: approval.decision,
      project: approval.project,
    };
  });
  // Meetings that do not exist, or are another community's, have no motions: the same empty answer.
  const minutes = motions.length ? await minutesLink(orgId, { status: "passed", meeting: { id: meetingId } }) : null;
  return { motions, minutes };
});
