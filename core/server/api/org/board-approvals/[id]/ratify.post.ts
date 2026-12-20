/**
 * POST /api/org/board-approvals/:id/ratify — `{ orgId|slug, meeting }`:
 * bring a motion the board already passed (a `sign_off` or a `board_vote`) to a
 * later meeting "to ratify" (docs/spec-decision-track.md, slice 2). A board seat
 * or an admin; a board or special meeting that is scheduled or under way.
 *
 * Sets `meeting` and nothing else on the approval: it keeps its status, counts
 * and original `decided_at`. The meeting's agenda gets an item ("To ratify: …")
 * under "Motions", and its minutes get a Decisions row ("Ratified: …", passed)
 * carrying who signed off, or the roll call of the board's earlier vote, linked
 * to the approval by id. Once, for one meeting: a motion already on a meeting
 * (a vote taken at one, or ratified) is refused (409 `already_on_meeting`).
 */
import { rollCallText } from "#core/shared/track/board-rule";
import { oneApprovalAtATime, updateApprovalIf } from "#core/server/utils/board-approvals";
import { approvalOrgId } from "#core/server/utils/board-approval-reads";
import { putDecisionInMinutes, putMotionOnAgenda, takeMotionOffAgenda } from "#core/server/utils/board-approval-papers";
import { approvalAnswer, loadVoteApproval, meetingByIdSpec, votableMeeting } from "#core/server/utils/board-approval-view";
import { outcomeOf } from "#core/server/utils/board-approval-votes";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await approvalOrgId({ orgId: raw.orgId, slug: raw.slug });
  const target = String(raw.meeting ?? "").trim();
  if (!target) throw createError({ statusCode: 400, statusMessage: "Choose the meeting to ratify it at." });
  const { id, approval, viewer, userId, seats, votes, rows } = await loadVoteApproval(event, orgId, { target: meetingByIdSpec(orgId, target) });
  if (!viewer.decides) throw createError({ statusCode: 403, statusMessage: "Only a board member or an administrator brings a motion to ratify." });
  const method = String(approval.method ?? "sign_off");
  if (approval.status !== "passed" || method === "meeting_vote") {
    throw createError({ statusCode: 409, statusMessage: "Only a motion the board passed by sign-off or by a vote outside a meeting is ratified.", data: { reason: "not_ratifiable" } });
  }
  if (approval.meeting?.id) throw createError({ statusCode: 409, statusMessage: "This is already on a meeting.", data: { reason: "already_on_meeting" } });
  const meetingRow = votableMeeting(rows.target?.[0], orgId);

  return oneApprovalAtATime(id, async () => {
    const landed = await updateApprovalIf(orgId, id, { status: { _eq: "passed" }, meeting: { _null: true } }, { meeting: target });
    if (!landed) throw createError({ statusCode: 409, statusMessage: "This changed just now. Refresh to see it.", data: { reason: "changed" } });
    const by = approval.decided_by && typeof approval.decided_by === "object" ? `${approval.decided_by.first_name ?? ""} ${approval.decided_by.last_name ?? ""}`.trim() : "";
    // The roll call of the vote as it was taken: the directors who voted then,
    // by name, not the seats as they stand today (a director may have left, a
    // new one joined).
    const seatOrder = (m: string) => {
      const i = seats.findIndex((s) => s.memberId === m);
      return i < 0 ? seats.length : i;
    };
    const voters = [...votes]
      .sort((a, b) => seatOrder(a.memberId) - seatOrder(b.memberId))
      .map((v) => ({ memberId: v.memberId, name: v.name || seats.find((s) => s.memberId === v.memberId)?.name || "A board member", userId: null }));
    const outcome = method === "board_vote" ? outcomeOf(method, voters, votes) : null;
    const earlier = outcome ? rollCallText(outcome) : `Signed off${by ? ` by ${by}` : ""}${approval.decided_at ? ` on ${String(approval.decided_at).slice(0, 10)}` : ""}.`;
    let agenda = "unchanged";
    let minutes = "unchanged";
    let warning: string | null = null;
    try {
      agenda = await putMotionOnAgenda(event, orgId, target, { approvalId: id, text: `To ratify: ${approval.motion}`, note: approval.decision?.title ? `Decision: ${approval.decision.title}` : null });
      minutes = await putDecisionInMinutes(event, orgId, target, {
        approvalId: id,
        motion: `Ratified: ${approval.motion}`,
        rollCall: earlier,
        movedBy: "",
        seconded: "",
        result: "passed",
        tally: outcome ? outcome.tally : null,
      });
    } catch (e: any) {
      console.error("[board-approvals/ratify] papers not written:", e?.message ?? e);
      await takeMotionOffAgenda(event, orgId, target, id).catch(() => {});
      warning = "The motion is on the meeting, but its agenda item or minutes row could not be written. Add it by hand.";
    }
    return { ...approvalAnswer({ ...approval, meeting: meetingRow }, { seats, votes, userId, viewer }), agenda, minutes, warning };
  });
});
