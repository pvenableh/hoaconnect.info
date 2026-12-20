/**
 * POST /api/org/board-approvals/:id/vote — `{ orgId|slug, vote: "yes" | "no" | "abstain" }`:
 * a director's vote on a motion the board votes on (docs/spec-decision-track.md,
 * slice 2). Current board seats only, by their own membership: a manager or an
 * admin with no seat runs the vote and casts none (403). The vote is named, and
 * a director may change it until the vote closes.
 *
 * Open means: still pending or tabled, method `board_vote`, or `meeting_vote`
 * with its meeting scheduled or under way. The row's id is a UUIDv5 of
 * (approval, member), so two taps make one vote. A vote that lands as the vote
 * closes is taken back and refused (409), never left uncounted.
 */
import { createItem, updateItem } from "@directus/sdk";
import { BOARD_VOTES, type BoardVote } from "#core/shared/track/records";
import { rereadApproval } from "#core/server/utils/board-approvals";
import { approvalOrgId } from "#core/server/utils/board-approval-reads";
import { approvalAnswer, isVotable, loadVoteApproval } from "#core/server/utils/board-approval-view";
import { VOTES, boardVoteId, clearOneVote, namedVotes, seatOfUser } from "#core/server/utils/board-approval-votes";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await approvalOrgId({ orgId: raw.orgId, slug: raw.slug });
  const vote = String(raw.vote ?? "") as BoardVote;
  if (!(BOARD_VOTES as readonly string[]).includes(vote)) throw createError({ statusCode: 400, statusMessage: "Vote yes, no or abstain." });
  const loaded = await loadVoteApproval(event, orgId);
  const { id, approval, viewer, userId, seats, votes } = loaded;
  const seat = seatOfUser(seats, userId);
  if (!seat) throw createError({ statusCode: 403, statusMessage: "Only a current board member votes. An administrator or manager runs the vote and does not cast one.", data: { reason: "not_a_seat" } });
  const answer = approvalAnswer(approval, { seats, votes, userId, viewer });
  if (!isVotable(answer.approval)) {
    throw createError({ statusCode: 409, statusMessage: answer.approval.status === "passed" || answer.approval.status === "failed" ? "The vote is closed." : "This motion is not open for a vote.", data: { reason: "not_open" } });
  }

  const directus = getTypedDirectus();
  const rowId = boardVoteId(id, seat.memberId);
  const earlier = votes.find((v) => v.memberId === seat.memberId)?.vote ?? null;
  if (earlier !== vote) {
    try {
      await directus.request(createItem(VOTES as never, { id: rowId, approval: id, organization: orgId, member: seat.memberId, vote } as never));
    } catch (e: any) {
      // Their earlier vote holds this id: change it.
      if (e?.errors?.[0]?.extensions?.code !== "RECORD_NOT_UNIQUE") throw e;
      await directus.request(updateItem(VOTES as never, rowId as never, { vote } as never));
    }
    // The vote may have closed while this was written: take it back rather than leave it uncounted.
    const now = await rereadApproval(orgId, id);
    if (!now || (now.status !== "pending" && now.status !== "tabled")) {
      await clearOneVote(orgId, id, seat.memberId, earlier).catch((e) => console.error("[board-approvals/vote] late vote not taken back:", e?.message ?? e));
      throw createError({ statusCode: 409, statusMessage: "The vote closed before yours landed. It was not counted.", data: { reason: "closed" } });
    }
  }
  const after = [...votes.filter((v) => v.memberId !== seat.memberId), { memberId: seat.memberId, vote }];
  return approvalAnswer(approval, { seats, votes: namedVotes(after.map((v) => ({ member: v.memberId, vote: v.vote }))), userId, viewer });
});
