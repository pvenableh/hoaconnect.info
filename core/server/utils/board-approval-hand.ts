/**
 * A vote the board took by hand (docs/spec-decision-track.md, slice 2): whoever
 * runs the meeting types who moved, who seconded, and each seat's vote. Only
 * current seats are named, and only a seat moves or seconds; a vote of null
 * takes one back. A key left out changes nothing.
 */
import { z } from "zod";
import type { SeatRow } from "./board-approval-votes";
import { BOARD_VOTES, type BoardVote } from "#core/shared/track/records";

const member = z.string().min(1).max(64).nullable();
const handBody = z.object({
  movedBy: member.optional(),
  secondedBy: member.optional(),
  votes: z.array(z.object({ memberId: z.string().min(1).max(64), vote: z.enum(BOARD_VOTES).nullable() })).max(100).optional(),
});

export interface Hand {
  movedBy?: string | null;
  secondedBy?: string | null;
  votes?: Array<{ memberId: string; vote: BoardVote | null }>;
}

export function parseHand(raw: unknown, seats: readonly SeatRow[]): Hand {
  const parsed = handBody.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: "Check who moved, who seconded and each vote." });
  const hand = parsed.data as Hand;
  const isSeat = (id: string | null | undefined) => !id || seats.some((s) => s.memberId === id);
  if (!isSeat(hand.movedBy) || !isSeat(hand.secondedBy)) throw createError({ statusCode: 400, statusMessage: "Only a current board member moves or seconds." });
  for (const v of hand.votes ?? []) if (!isSeat(v.memberId)) throw createError({ statusCode: 400, statusMessage: "A vote can only be recorded for a current board member." });
  return hand;
}

/** The approval's fields a hand vote sets. */
export const handPatch = (hand: Hand): Record<string, unknown> => ({
  ...(hand.movedBy !== undefined ? { moved_by: hand.movedBy } : {}),
  ...(hand.secondedBy !== undefined ? { seconded_by: hand.secondedBy } : {}),
});

/** The votes as they stand once the hand's are laid over the cast ones. */
export function overlayVotes(cast: ReadonlyArray<{ memberId: string; vote: BoardVote }>, hand: Hand): Array<{ memberId: string; vote: BoardVote }> {
  const map = new Map(cast.map((v) => [v.memberId, v.vote] as const));
  for (const v of hand.votes ?? []) {
    if (v.vote) map.set(v.memberId, v.vote);
    else map.delete(v.memberId);
  }
  return [...map].map(([memberId, vote]) => ({ memberId, vote }));
}
