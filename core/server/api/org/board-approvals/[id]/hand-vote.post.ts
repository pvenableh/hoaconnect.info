/**
 * POST /api/org/board-approvals/:id/hand-vote — `{ orgId|slug, movedBy?, secondedBy?, votes?: [{ memberId, vote: "yes"|"no"|"abstain"|null }] }`:
 * the board voted by hand at the meeting (docs/spec-decision-track.md, slice 2).
 * Whoever runs the meeting (a board seat, an admin, or the `meetings` grant)
 * types who moved, who seconded and each seat's vote. It records; it does not
 * close: Close the vote applies the rule. Only on a `meeting_vote` that is open
 * and on a meeting that is not over. Votes that land as the vote closes are put
 * back and refused (409 `closed`), as a director's own vote is.
 */
import { oneApprovalAtATime, rereadApproval, updateApprovalIf } from "#core/server/utils/board-approvals";
import { approvalOrgId } from "#core/server/utils/board-approval-reads";
import { approvalAnswer, isVotable, loadVoteApproval } from "#core/server/utils/board-approval-view";
import { handPatch, overlayVotes, parseHand } from "#core/server/utils/board-approval-hand";
import { writeVotes } from "#core/server/utils/board-approval-votes";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await approvalOrgId({ orgId: raw.orgId, slug: raw.slug });
  const { id, approval, viewer, userId, seats, votes } = await loadVoteApproval(event, orgId);
  if (!viewer.decides && !viewer.meetings) throw createError({ statusCode: 403, statusMessage: "Only the board or whoever runs the meeting records a vote taken by hand." });
  const hand = parseHand(raw, seats);
  const view = approvalAnswer(approval, { seats, votes, userId, viewer });
  if (view.approval.method !== "meeting_vote") throw createError({ statusCode: 409, statusMessage: "A vote by hand is for a motion voted at a meeting.", data: { reason: "method" } });
  if (!isVotable(view.approval)) throw createError({ statusCode: 409, statusMessage: "This motion is not open for a vote.", data: { reason: "not_open" } });

  return oneApprovalAtATime(id, async () => {
    const patch = handPatch(hand);
    if (Object.keys(patch).length && !(await updateApprovalIf(orgId, id, { status: { _in: ["pending", "tabled"] } }, patch))) {
      throw createError({ statusCode: 409, statusMessage: "The vote closed. Refresh to see it.", data: { reason: "closed" } });
    }
    if (hand.votes?.length) {
      await writeVotes(orgId, id, hand.votes);
      // The vote may have closed while these were written: put them back rather than leave them uncounted.
      const now = await rereadApproval(orgId, id);
      if (!now || (now.status !== "pending" && now.status !== "tabled")) {
        const earlier = hand.votes.map((v) => ({ memberId: v.memberId, vote: votes.find((c) => c.memberId === v.memberId)?.vote ?? null }));
        await writeVotes(orgId, id, earlier).catch((e) => console.error("[board-approvals/hand-vote] late votes not taken back:", e?.message ?? e));
        throw createError({ statusCode: 409, statusMessage: "The vote closed before these landed. They were not counted.", data: { reason: "closed" } });
      }
    }
    const nowVotes = overlayVotes(votes, hand);
    const nameOf = (m: string | null | undefined) => (m ? (seats.find((s) => s.memberId === m)?.name ?? "") : "");
    const row = {
      ...approval,
      ...(hand.movedBy !== undefined ? { moved_by: hand.movedBy ? { id: hand.movedBy, first_name: nameOf(hand.movedBy), last_name: "" } : null } : {}),
      ...(hand.secondedBy !== undefined ? { seconded_by: hand.secondedBy ? { id: hand.secondedBy, first_name: nameOf(hand.secondedBy), last_name: "" } : null } : {}),
    };
    return approvalAnswer(row, { seats, votes: nowVotes, userId, viewer });
  });
});
