/**
 * POST /api/org/board-approvals/:id/meeting — `{ orgId|slug, meeting: id | null }`:
 * put the motion on a meeting, move it to another, or take it off
 * (docs/spec-decision-track.md, slice 2, "Add to a meeting"). A board seat or an
 * admin, on a motion that is still open, and a board or special meeting that
 * is scheduled or under way.
 *
 * Writes `meeting` and keeps the meeting's AGENDA in step: the motion is an item
 * under "Motions", linked to the approval by id, put there, moved (taken from the
 * old agenda) or taken off. The agenda's working copy changes; a posted agenda
 * keeps showing what was posted until it is posted again, as every edit to a
 * paper does. A meeting with no agenda yet gets a draft holding just the motion.
 *
 * Taking a `meeting_vote` off its meeting, or moving one after votes were cast,
 * is refused when votes exist (409 `has_votes`); with none, the method goes back
 * to `sign_off` (`methodReset: true`) because a vote at a meeting needs one.
 * A passed approval is not moved here: see ratify.
 */
import { isOpenApproval } from "#core/shared/track/approval";
import { oneApprovalAtATime, updateApprovalIf } from "#core/server/utils/board-approvals";
import { approvalOrgId } from "#core/server/utils/board-approval-reads";
import { putMotionOnAgenda, takeMotionOffAgenda } from "#core/server/utils/board-approval-papers";
import { approvalAnswer, loadVoteApproval, meetingByIdSpec, votableMeeting } from "#core/server/utils/board-approval-view";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await approvalOrgId({ orgId: raw.orgId, slug: raw.slug });
  const target = raw.meeting == null || raw.meeting === "" ? null : String(raw.meeting);
  const loaded = await loadVoteApproval(event, orgId, target ? { target: meetingByIdSpec(orgId, target) } : {});
  const { id, approval, viewer, userId, seats, votes, rows } = loaded;
  if (!viewer.decides) throw createError({ statusCode: 403, statusMessage: "Only a board member or an administrator puts a motion on a meeting." });
  if (!isOpenApproval(approval.status)) {
    throw createError({ statusCode: 409, statusMessage: "The board has already decided this. To bring it to a later meeting, ratify it.", data: { reason: "already_decided" } });
  }
  const oldId: string | null = approval.meeting?.id ? String(approval.meeting.id) : null;
  const method = String(approval.method ?? "sign_off");
  if (target === oldId) return { ...approvalAnswer(approval, { seats, votes, userId, viewer }), paper: "unchanged" as const, methodReset: false };
  if (method === "meeting_vote" && votes.length) {
    throw createError({ statusCode: 409, statusMessage: "Votes were cast at that meeting. Table the motion to bring it to another.", data: { reason: "has_votes" } });
  }
  const meetingRow = target ? votableMeeting(rows.target?.[0], orgId) : null;

  return oneApprovalAtATime(id, async () => {
    const methodReset = !target && method === "meeting_vote";
    const patch: Record<string, unknown> = { meeting: target, ...(methodReset ? { method: "sign_off" } : {}) };
    // Written first, so the item is never on an agenda the approval is not on.
    let paper: "written" | "unchanged" | "missing" = "unchanged";
    if (target) paper = await putMotionOnAgenda(event, orgId, target, { approvalId: id, text: approval.motion, note: approval.decision?.title ? `Decision: ${approval.decision.title}` : null });
    const landed = await updateApprovalIf(orgId, id, { status: { _in: ["pending", "tabled"] }, meeting: oldId ? { _eq: oldId } : { _null: true } }, patch);
    if (!landed) {
      if (target) await takeMotionOffAgenda(event, orgId, target, id).catch((e) => console.error("[board-approvals/meeting] agenda item not removed:", e?.message ?? e));
      throw createError({ statusCode: 409, statusMessage: "This changed just now. Refresh to see it.", data: { reason: "changed" } });
    }
    let warning: string | null = null;
    if (oldId) {
      try {
        paper = (await takeMotionOffAgenda(event, orgId, oldId, id)) === "written" && !target ? "written" : paper;
      } catch (e: any) {
        console.error("[board-approvals/meeting] old agenda item not removed:", e?.message ?? e);
        warning = "The motion moved, but its item could not be taken off the earlier meeting's agenda. Remove it there.";
      }
    }
    const row = { ...approval, ...patch, meeting: meetingRow };
    return { ...approvalAnswer(row, { seats, votes, userId, viewer }), paper, methodReset, warning };
  });
});
