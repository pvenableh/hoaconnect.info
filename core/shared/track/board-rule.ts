/**
 * The outcome of a board vote (docs/spec-decision-track.md, slice 2, "The rule").
 * Votes are named: each seat's yes, no or abstain is on the record, and a seat
 * that did not vote is listed as not voting.
 *
 *   board_vote    taken without a meeting: passes only when EVERY current seat
 *                 votes yes (unanimous written consent). One no, one abstention
 *                 or one seat not voting, and it fails.
 *   meeting_vote  yes is more than half of the seats voting (abstentions aside),
 *                 and at least half of all seats voted (abstentions count as
 *                 having voted). A tie fails.
 *
 * Only votes from current seats count: someone whose term ended, or who left,
 * is neither counted nor listed. Pure: no Directus, no H3, no clock.
 */
import type { ApprovalMethod, BoardVote } from "./records";

export interface BoardSeat {
  /** The member the seat is held by; one seat per person. */
  readonly memberId: string;
  readonly name: string;
  readonly office?: string | null;
}

export interface NamedVote {
  readonly memberId: string;
  readonly vote: BoardVote;
}

export interface BoardOutcome {
  readonly result: "passed" | "failed";
  readonly yes: number;
  readonly no: number;
  readonly abstain: number;
  readonly seats: number;
  /** "4 to 1": yes to no, as the minutes' Decisions row prints it. */
  readonly tally: string;
  readonly yesNames: string[];
  readonly noNames: string[];
  readonly abstainNames: string[];
  readonly notVoting: string[];
  /** "Passed 4 to 1. Yes: Lee, Park, Chen, Diaz. No: Ito." */
  readonly sentence: string;
  /** Why it failed, when the rule says so in more than the count ("A vote outside a meeting needs every seat to say yes."). */
  readonly reason: string | null;
}

const list = (label: string, names: readonly string[]) => (names.length ? ` ${label}: ${names.join(", ")}.` : "");

/** The roll call alone, with no result: "Yes: A, B. No: C. Abstained: D. Not voting: E." */
export function rollCallText(r: Pick<BoardOutcome, "yesNames" | "noNames" | "abstainNames" | "notVoting">): string {
  return (list("Yes", r.yesNames) + list("No", r.noNames) + list("Abstained", r.abstainNames) + list("Not voting", r.notVoting)).trim();
}

export function boardOutcome(input: {
  readonly method: ApprovalMethod;
  readonly seats: readonly BoardSeat[];
  readonly votes: readonly NamedVote[];
}): BoardOutcome {
  const seats: BoardSeat[] = [];
  for (const s of input.seats) if (!seats.some((x) => x.memberId === s.memberId)) seats.push(s);
  const byMember = new Map<string, BoardVote>();
  for (const v of input.votes) byMember.set(v.memberId, v.vote);

  const yesNames: string[] = [];
  const noNames: string[] = [];
  const abstainNames: string[] = [];
  const notVoting: string[] = [];
  for (const s of seats) {
    const v = byMember.get(s.memberId);
    if (v === "yes") yesNames.push(s.name);
    else if (v === "no") noNames.push(s.name);
    else if (v === "abstain") abstainNames.push(s.name);
    else notVoting.push(s.name);
  }
  const yes = yesNames.length;
  const no = noNames.length;
  const abstain = abstainNames.length;
  const voted = yes + no + abstain;

  let passed: boolean;
  let reason: string | null = null;
  if (input.method === "board_vote") {
    passed = seats.length > 0 && yes === seats.length;
    if (!passed) reason = "A vote taken outside a meeting passes only when every seat votes yes.";
  } else {
    passed = yes > no && voted * 2 >= seats.length;
    if (!passed) {
      if (yes === no && yes > 0) reason = "A tie fails.";
      else if (voted * 2 < seats.length) reason = "Fewer than half of the seats voted.";
    }
  }

  const tally = `${yes} to ${no}`;
  const result = passed ? "passed" : "failed";
  const head = `${passed ? "Passed" : "Failed"} ${tally}.`;
  const base = { yesNames, noNames, abstainNames, notVoting };
  return {
    result,
    yes,
    no,
    abstain,
    seats: seats.length,
    tally,
    ...base,
    notVoting,
    sentence: `${head}${passed || !reason ? "" : ` ${reason}`}${list("Yes", yesNames)}${list("No", noNames)}${list("Abstained", abstainNames)}${list("Not voting", notVoting)}`,
    reason,
  };
}
