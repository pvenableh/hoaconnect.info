/**
 * A board motion on the meeting room's screen (docs/spec-decision-track.md,
 * slice 2, "In the meeting"), on the pattern of the live poll slide
 * (`core/shared/presentations/live-poll.ts`): the motion, the option's image
 * and cost, and how many seats have voted.
 *
 * While the vote is open the screen carries the count only, never who voted
 * or how: it is shown to the whole room. Once the vote is decided it carries
 * the result sentence and the roll call by name, as the minutes do.
 *
 * Pure: no Directus, no H3, no DOM, no clock.
 */
import { boardOutcome, type BoardSeat, type NamedVote } from "./board-rule";
import type { BoardVote } from "./records";

export interface MotionScreenRoll {
  /** "Passed 4 to 1." or "Failed 2 to 2. A tie fails.": the result without the names. */
  result: string;
  /** "Passed 4 to 1. Yes: Lee, Park, Chen, Diaz. No: Ito." */
  sentence: string;
  yes: string[];
  no: string[];
  abstain: string[];
  notVoting: string[];
}

/** GET /api/org/board-approvals/:id/screen. */
export interface MotionScreen {
  id: string;
  motion: string;
  method: string;
  status: "pending" | "passed" | "failed" | "tabled";
  option: { label: string; cost: number | null; image: string | null } | null;
  /** A vote may be cast now (`isVotable`). */
  open: boolean;
  /** Seats that have voted, and seats in all: counts only. */
  voted: number;
  seats: number;
  /** "3 of 5 directors have voted". */
  turnout: string;
  /** Once passed or failed: the result and the roll call by name. Null before that. */
  roll: MotionScreenRoll | null;
  /** A decided sign-off, which has no roll call: "Approved by Avery Admin." Null otherwise. */
  signedOff: string | null;
  /** Why it was tabled, when it was. */
  note: string | null;
  viewer: {
    /** Holds a seat and the vote is open: the Yes, No and Abstain buttons. */
    canVote: boolean;
    /** The caller's own vote, and only theirs. */
    myVote: BoardVote | null;
  };
}

/** "3 of 5 directors have voted"; "1 of 1 director has voted". */
export function motionTurnout(voted: number, seats: number): string {
  const n = Math.max(0, seats);
  const v = Math.min(Math.max(0, voted), n);
  return `${v} of ${n} ${n === 1 ? "director" : "directors"} ${v === 1 && n === 1 ? "has" : "have"} voted`;
}

const STATUSES = ["pending", "passed", "failed", "tabled"] as const;

/**
 * The screen for one approval. `seats` are the seats of the record (today's
 * while open, those held when it was decided after: `seatsOfRecord`); only
 * their votes are counted. `mine` is the caller's seat, if they hold one.
 */
export function motionScreenOf(input: {
  approval: {
    id: string;
    motion: string;
    method: string;
    status: string;
    optionLabel: string | null;
    optionCost: number | null;
    note?: string | null;
    decidedByName?: string | null;
  };
  seats: readonly BoardSeat[];
  votes: readonly NamedVote[];
  open: boolean;
  mine: string | null;
  image?: string | null;
}): MotionScreen {
  const { approval, seats, votes, open, mine } = input;
  const seated = new Set(seats.map((s) => s.memberId));
  const counted = votes.filter((v) => seated.has(v.memberId));
  const status = (STATUSES as readonly string[]).includes(approval.status) ? (approval.status as MotionScreen["status"]) : "pending";
  const decided = status === "passed" || status === "failed";
  const outcome =
    decided && approval.method !== "sign_off" ? boardOutcome({ method: approval.method === "board_vote" ? "board_vote" : "meeting_vote", seats, votes: counted }) : null;
  const myVote = mine ? (counted.find((v) => v.memberId === mine)?.vote ?? null) : null;
  return {
    id: approval.id,
    motion: approval.motion,
    method: approval.method,
    status,
    option: approval.optionLabel ? { label: approval.optionLabel, cost: approval.optionCost, image: input.image ?? null } : null,
    open,
    voted: counted.length,
    seats: seats.length,
    turnout: motionTurnout(counted.length, seats.length),
    roll: outcome
      ? {
          result: `${outcome.result === "passed" ? "Passed" : "Failed"} ${outcome.tally}.${outcome.result === "failed" && outcome.reason ? ` ${outcome.reason}` : ""}`,
          sentence: outcome.sentence,
          yes: outcome.yesNames,
          no: outcome.noNames,
          abstain: outcome.abstainNames,
          notVoting: outcome.notVoting,
        }
      : null,
    signedOff:
      decided && approval.method === "sign_off"
        ? `${status === "passed" ? "Approved" : "Not approved"} by ${approval.decidedByName ? approval.decidedByName : "the board's sign-off"}.`
        : null,
    note: status === "tabled" ? (approval.note ?? null) : null,
    viewer: { canVote: open && !!mine && seated.has(mine), myVote },
  };
}

/** The room reads the motion again on the next tick only while it is on screen, the tab is visible and the vote is open. */
export function shouldRefreshMotion(s: { active: boolean; visible: boolean; screen: Pick<MotionScreen, "open"> | null; failed?: boolean }): boolean {
  if (!s.active || !s.visible) return false;
  return s.screen ? s.screen.open : !!s.failed;
}
