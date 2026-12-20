/**
 * POST /api/org/board-approvals/:id/method — `{ orgId|slug, method }`:
 * how the board approves this motion (docs/spec-decision-track.md, slice 2):
 * `sign_off` (one seat or an admin; the default), `board_vote` (every seat
 * votes in the app, with no meeting; unanimous) or `meeting_vote` (voted at a
 * board meeting and recorded in its minutes). A board seat or an admin, on a
 * motion that is still open.
 *
 * `meeting_vote` needs the motion on a meeting first (409 `needs_meeting`).
 * The method cannot change once a vote is cast under it (409 `has_votes`): the
 * votes were given under another rule. Lands only on the approval as read.
 * Answers with the approval, its seats and votes, and what the caller may do.
 */
import { APPROVAL_METHODS, type ApprovalMethod } from "#core/shared/track/records";
import { isOpenApproval } from "#core/shared/track/approval";
import { oneApprovalAtATime, updateApprovalIf } from "#core/server/utils/board-approvals";
import { approvalOrgId } from "#core/server/utils/board-approval-reads";
import { approvalAnswer, loadVoteApproval } from "#core/server/utils/board-approval-view";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await approvalOrgId({ orgId: raw.orgId, slug: raw.slug });
  const method = String(raw.method ?? "");
  if (!(APPROVAL_METHODS as readonly string[]).includes(method)) {
    throw createError({ statusCode: 400, statusMessage: "Choose a sign-off, a vote of the board, or a vote at a meeting." });
  }
  const loaded = await loadVoteApproval(event, orgId);
  const { id, approval, viewer, userId, seats, votes } = loaded;
  if (!viewer.decides) throw createError({ statusCode: 403, statusMessage: "Only a board member or an administrator chooses how the board approves." });
  if (!isOpenApproval(approval.status)) throw createError({ statusCode: 409, statusMessage: "The board has already decided this.", data: { reason: "already_decided" } });
  const current = String(approval.method ?? "sign_off");
  if (current === method) return approvalAnswer(approval, { seats, votes, userId, viewer });
  if (votes.length) throw createError({ statusCode: 409, statusMessage: "Votes were already cast under the current method. They stand until the vote closes.", data: { reason: "has_votes" } });
  if (method === "meeting_vote" && !approval.meeting?.id) {
    throw createError({ statusCode: 409, statusMessage: "Put it on a board meeting first: a vote at a meeting needs one.", data: { reason: "needs_meeting" } });
  }
  return oneApprovalAtATime(id, async () => {
    const landed = await updateApprovalIf(orgId, id, { status: { _in: ["pending", "tabled"] }, method: { _eq: current } }, { method: method as ApprovalMethod });
    if (!landed) throw createError({ statusCode: 409, statusMessage: "This changed just now. Refresh to see it.", data: { reason: "changed" } });
    return approvalAnswer({ ...approval, method }, { seats, votes, userId, viewer });
  });
});
