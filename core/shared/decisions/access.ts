/**
 * Who may run, see and vote in a community's decisions
 * (docs/spec-decisions.md, "Who may do what"). Replaces
 * core/shared/polls/access.ts once the routes move to it (step 2).
 *
 *   run    admin, a board seat, whoever works `feedback` (a manager with the
 *          grant, a helper or committee holding it). As today.
 *   see    whoever runs sees every decision, drafts included. An active member
 *          sees an open or closed decision whose audience reaches them. A
 *          draft is absent for a member until it is shared as "Coming to a
 *          vote" (`shared_at`), and then seen as an open one is, not voted on.
 *   vote   poll: an active member the audience reaches, as a resident (below).
 *          ballot: an active member with a CURRENT owner link to a unit on the
 *          ballot's eligibility list. A ballot's audience is always owners.
 *
 * **Running is not voting.** A board seat or manager with no residency the
 * audience accepts does not vote: under `all`, `owners` or `tenants` a vote
 * needs an owner or tenant residency; under `board_members` it needs the seat.
 *
 * **A unit has one vote.** Any current owner may cast or change it until the
 * deadline; the latest change stands. It cannot be withdrawn. A poll vote can
 * be changed or withdrawn until the poll closes.
 *
 * **An owner's representative votes only where the board turned it on**
 * (`can_vote` on their unit link). They share the unit's one vote and never
 * outrank an owner: they may cast it and change what they cast themselves, and
 * a vote someone else set stands. An owner may change theirs.
 *
 * Pure: no Directus, no H3, no clock (the caller passes `now`).
 */
import { audienceReaches, type AudienceResidency } from "../audience/reach";
import type { RoleContext } from "../roles/role-context";
import { kindOf, refId, type DecisionRow, type OwnerLinkRow } from "./records";

/** The caller as decisions see them, in ONE community. */
export interface DecisionViewer {
  /** Admin, board seat, or works `feedback`. */
  readonly runs: boolean;
  /** Holds an ACTIVE membership here; pending, inactive and archived are not. */
  readonly active: boolean;
  readonly residency: AudienceResidency;
  /** Holds a current board seat here. */
  readonly board: boolean;
  /** Represents an owner without voting authority: sees as an owner, votes on nothing. */
  readonly noVote?: boolean;
}

/** The viewer from a resolved role context. */
export function decisionViewerOf(ctx: RoleContext): DecisionViewer {
  return {
    runs: ctx.hats.admin || ctx.hats.board || ctx.areas.feedback?.canWork === true,
    active: ctx.active,
    residency: ctx.residency,
    board: ctx.hats.board,
  };
}

/** May create, edit a draft, open, close, extend and reopen. */
export function canRunDecisions(viewer: DecisionViewer): boolean {
  return viewer.runs;
}

/** The audience a decision is aimed at. A ballot's is always owners. */
export function decisionAudience(decision: Pick<DecisionRow, "kind" | "target_audience">): string {
  return kindOf(decision) === "ballot" ? "owners" : (decision.target_audience ?? "all");
}

/** Does the decision's audience reach this viewer? Never a membership that is not active. */
export function decisionReaches(
  decision: Pick<DecisionRow, "kind" | "target_audience">,
  viewer: DecisionViewer
): boolean {
  if (viewer.active !== true) return false;
  return audienceReaches(decisionAudience(decision), viewer);
}

/** A draft shared as "Coming to a vote": readable and open for questions, not votable. */
export function isComingToAVote(decision: { readonly status?: string | null; readonly shared_at?: string | null }): boolean {
  return decision.status === "draft" && !!decision.shared_at;
}

/** May the viewer see this decision at all? A board seat runs, so it sees every one. */
export function canSeeDecision(
  decision: Pick<DecisionRow, "kind" | "status" | "target_audience" | "shared_at">,
  viewer: DecisionViewer
): boolean {
  if (viewer.runs) return true;
  if (decision.status !== "open" && decision.status !== "closed" && !isComingToAVote(decision)) return false;
  return decisionReaches(decision, viewer);
}

/** Has the deadline passed? No deadline never passes; an unreadable one does not either. */
export function pastDeadline(decision: Pick<DecisionRow, "closes_at">, now: Date): boolean {
  if (!decision.closes_at) return false;
  const at = new Date(decision.closes_at).getTime();
  if (Number.isNaN(at)) return false;
  return now.getTime() >= at;
}

export type VoteRefusal =
  | "wrong_kind"
  | "not_open"
  | "past_deadline"
  | "inactive"
  | "not_in_audience"
  | "not_owner"
  | "not_authorized"
  | "set_by_other"
  | "not_eligible"
  | "choose_unit";

export type PollVoteDecision =
  | { readonly ok: true; readonly action: "cast" | "changed" }
  | { readonly ok: false; readonly reason: VoteRefusal };

function openForVotes(
  decision: Pick<DecisionRow, "status" | "closes_at">,
  now: Date
): VoteRefusal | null {
  if (decision.status !== "open") return "not_open";
  if (pastDeadline(decision, now)) return "past_deadline";
  return null;
}

/**
 * May the viewer vote on this poll at all (as a resident the audience accepts)?
 * Open and deadline aside: the page uses it to say "you are not asked" apart
 * from "voting has closed".
 */
export function pollAudienceVotes(
  decision: Pick<DecisionRow, "kind" | "target_audience">,
  viewer: DecisionViewer
): boolean {
  if (!decisionReaches(decision, viewer)) return false;
  if (decisionAudience(decision) === "board_members") return viewer.board;
  return viewer.residency !== "none" && viewer.noVote !== true;
}

/** Cast or change a vote on a poll. `hasVoted`: the viewer already has a vote on it. */
export function decidePollVote(
  decision: Pick<DecisionRow, "kind" | "status" | "closes_at" | "target_audience">,
  viewer: DecisionViewer,
  hasVoted: boolean,
  now: Date
): PollVoteDecision {
  if (kindOf(decision) !== "poll") return { ok: false, reason: "wrong_kind" };
  const closed = openForVotes(decision, now);
  if (closed) return { ok: false, reason: closed };
  if (viewer.active !== true) return { ok: false, reason: "inactive" };
  if (!pollAudienceVotes(decision, viewer)) {
    const unauthorized = viewer.noVote === true && decisionReaches(decision, viewer) && decisionAudience(decision) !== "board_members";
    return { ok: false, reason: unauthorized ? "not_authorized" : "not_in_audience" };
  }
  return { ok: true, action: hasVoted ? "changed" : "cast" };
}

/** Withdraw a vote: polls only, while open and before the deadline. A ballot vote stands. */
export function decideWithdraw(
  decision: Pick<DecisionRow, "kind" | "status" | "closes_at" | "target_audience">,
  viewer: DecisionViewer,
  hasVoted: boolean,
  now: Date
): { readonly ok: true } | { readonly ok: false; readonly reason: VoteRefusal | "no_vote" } {
  const vote = decidePollVote(decision, viewer, hasVoted, now);
  if (!vote.ok) return vote;
  return hasVoted ? { ok: true } : { ok: false, reason: "no_vote" };
}

// ── Ballots: a unit's vote, by its current owners ───────────────────────────

/**
 * Is this `hoa_member_units` row a current OWNER link as of `now`? `end_date`
 * null or later than now. A tenant link never is.
 */
export function isCurrentOwnerLink(link: OwnerLinkRow, now: Date): boolean {
  if (link.member_type !== "owner") return false;
  if (!link.end_date) return true;
  const end = new Date(link.end_date).getTime();
  // Unreadable: kept, as residency keeps it (core/shared/members/residency.ts).
  if (Number.isNaN(end)) return true;
  return end > now.getTime();
}

/** The units this member currently owns, in link order, without repeats. */
export function currentOwnedUnitIds(links: readonly OwnerLinkRow[], now: Date): string[] {
  const out: string[] = [];
  for (const link of links) {
    const unit = refId(link.unit_id);
    if (unit && isCurrentOwnerLink(link, now) && !out.includes(unit)) out.push(unit);
  }
  return out;
}

/** May this link cast its unit's vote as of `now`: a current owner's, or a representative's with voting turned on. */
export function isCurrentVoterLink(link: OwnerLinkRow, now: Date): boolean {
  if (link.member_type === "representative") return link.can_vote === true && isCurrentOwnerLink({ ...link, member_type: "owner" }, now);
  return isCurrentOwnerLink(link, now);
}

/** The units whose vote a member may cast, in link order, without repeats. */
export function currentVotingUnitIds(links: readonly OwnerLinkRow[], now: Date): string[] {
  const out: string[] = [];
  for (const link of links) {
    const unit = refId(link.unit_id);
    if (unit && isCurrentVoterLink(link, now) && !out.includes(unit)) out.push(unit);
  }
  return out;
}

/** The eligible units this member may vote for on a ballot: theirs to vote now, and on the list. */
export function ballotUnitsFor(
  links: readonly OwnerLinkRow[],
  eligibleUnitIds: readonly string[],
  now: Date
): string[] {
  const eligible = new Set(eligibleUnitIds);
  return currentVotingUnitIds(links, now).filter((u) => eligible.has(u));
}

/** May this member see the unit's choice, who cast it, and its log? Whoever may cast it, and no one else. */
export function seesUnitVote(links: readonly OwnerLinkRow[], unitId: string, now: Date): boolean {
  return currentVotingUnitIds(links, now).includes(unitId);
}

export type BallotVoteDecision =
  | { readonly ok: true; readonly unitId: string; readonly action: "cast" | "changed" }
  | { readonly ok: false; readonly reason: VoteRefusal };

/**
 * Cast or change a unit's vote on a ballot.
 *
 * `unitId` is the unit the caller picked; it may be omitted only when they vote
 * for exactly one eligible unit. `votedUnitIds` are the eligible units that
 * already have a vote, whoever cast it: a co-owner's vote is changed, not
 * duplicated. `setByOthersUnitIds` are those last set by anyone but the caller,
 * which a representative may not change.
 */
export function decideBallotVote(input: {
  readonly decision: Pick<DecisionRow, "kind" | "status" | "closes_at">;
  readonly viewer: DecisionViewer;
  readonly links: readonly OwnerLinkRow[];
  readonly eligibleUnitIds: readonly string[];
  readonly votedUnitIds: readonly string[];
  readonly setByOthersUnitIds: readonly string[];
  readonly unitId?: string | null;
  readonly now: Date;
}): BallotVoteDecision {
  const { decision, viewer, links, eligibleUnitIds, votedUnitIds, now } = input;
  if (kindOf(decision) !== "ballot") return { ok: false, reason: "wrong_kind" };
  const closed = openForVotes(decision, now);
  if (closed) return { ok: false, reason: closed };
  if (viewer.active !== true) return { ok: false, reason: "inactive" };

  const voting = currentVotingUnitIds(links, now);
  if (!voting.length) return { ok: false, reason: viewer.noVote === true ? "not_authorized" : "not_owner" };
  const mine = ballotUnitsFor(links, eligibleUnitIds, now);

  let unitId = input.unitId ?? null;
  if (!unitId) {
    if (mine.length === 0) return { ok: false, reason: "not_eligible" };
    if (mine.length > 1) return { ok: false, reason: "choose_unit" };
    unitId = mine[0]!;
  }
  if (!voting.includes(unitId)) return { ok: false, reason: "not_owner" };
  if (!mine.includes(unitId)) return { ok: false, reason: "not_eligible" };
  if (input.setByOthersUnitIds.includes(unitId) && !currentOwnedUnitIds(links, now).includes(unitId)) {
    return { ok: false, reason: "set_by_other" };
  }

  return { ok: true, unitId, action: votedUnitIds.includes(unitId) ? "changed" : "cast" };
}

/** A closed poll can be reopened; a closed ballot is the community's record and cannot. */
export function canReopen(decision: Pick<DecisionRow, "kind" | "status">, viewer: DecisionViewer): boolean {
  return viewer.runs && decision.status === "closed" && kindOf(decision) === "poll";
}

/** The member-facing words for a refusal. */
export const VOTE_REFUSAL_TEXT: Record<VoteRefusal, string> = {
  wrong_kind: "This decision is not voted on that way.",
  not_open: "This decision is not open for votes.",
  past_deadline: "Voting on this decision has closed.",
  inactive: "Only active members vote.",
  not_in_audience: "This decision is not put to you.",
  not_owner: "Only a current owner of the unit votes on a ballot.",
  not_authorized: "You represent an owner here, and voting has not been turned on for you. Ask the board.",
  set_by_other: "Someone else set this unit's vote. A representative can change only a vote they cast themselves.",
  not_eligible: "That unit is not on this ballot.",
  choose_unit: "Choose which of your units you are voting for.",
};
