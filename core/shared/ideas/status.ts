/**
 * An idea's statuses and the loop (docs/spec-ideas.md, "Statuses and the
 * loop", "The ledger").
 *
 *   submitted     "New"                  → under_review, declined, voting, approved
 *   under_review  "Board is reviewing"   → voting, approved, declined, submitted
 *   voting        "Put to a vote"        → approved, declined, under_review
 *   approved      "Approved"             → done, declined
 *   declined      "Not going ahead"      → under_review
 *   done          "Done"                 → approved
 *
 * - Every change writes an `hoa_idea_events` row. A change to `declined`
 *   needs a note; any other may carry one (at most 1 000 characters).
 * - `voting` is the decision OPENING: the open route moves every linked idea
 *   that may go there. By hand (the status route) it needs a linked decision
 *   that is OPEN: a draft is invisible to members, so an idea cannot say
 *   "put to a vote" before its decision does, and a closed one is no longer
 *   a vote (step 4; the board marks the idea approved or declined instead).
 * - approved, declined and done are the ledger's outcomes. A reversal
 *   (approved → declined, done → approved) writes the new status's entry
 *   carrying the status it replaces; approved → done is progress, not one.
 * - declined → under_review writes `idea_reconsidered` (Decided 9), carrying
 *   the declined outcome it sets aside, so an owner-visible "not going ahead"
 *   row is never left uncorrected.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { MAX_STATUS_NOTE_LENGTH, statusOf, type IdeaStatus } from "./records";

export const IDEA_TRANSITIONS: Readonly<Record<IdeaStatus, readonly IdeaStatus[]>> = {
  submitted: ["under_review", "declined", "voting", "approved"],
  under_review: ["voting", "approved", "declined", "submitted"],
  voting: ["approved", "declined", "under_review"],
  approved: ["done", "declined"],
  declined: ["under_review"],
  done: ["approved"],
};

/** What members see. */
export const IDEA_STATUS_TEXT: Readonly<Record<IdeaStatus, string>> = {
  submitted: "New",
  under_review: "Board is reviewing",
  voting: "Put to a vote",
  approved: "Approved",
  declined: "Not going ahead",
  done: "Done",
};

/**
 * An idea's status as an `AppStatusDot` tone (docs/plan-ux-rollout.md W4.1),
 * the same reading as `IdeasIdeaStatusChip`: new is quiet, review waits, a
 * vote is information, approved and done are good news, declined is a no.
 */
export const IDEA_STATUS_TONE: Readonly<Record<IdeaStatus, "neutral" | "warn" | "info" | "good" | "bad">> = {
  submitted: "neutral",
  under_review: "warn",
  voting: "info",
  approved: "good",
  declined: "bad",
  done: "good",
};

/** Statuses an idea can be supported in (and a support withdrawn in). */
export const SUPPORTABLE_STATUSES: readonly IdeaStatus[] = ["submitted", "under_review", "voting"];

/** The statuses the ledger records. */
export const OUTCOME_STATUSES = ["approved", "declined", "done"] as const;
export type IdeaOutcomeStatus = (typeof OUTCOME_STATUSES)[number];

export const IDEA_LEDGER_EVENTS: Readonly<Record<IdeaOutcomeStatus, "idea_approved" | "idea_declined" | "idea_done">> = {
  approved: "idea_approved",
  declined: "idea_declined",
  done: "idea_done",
};

export function isOutcomeStatus(status: unknown): status is IdeaOutcomeStatus {
  return (OUTCOME_STATUSES as readonly string[]).includes(String(status));
}

/** The statuses `from` may move to, in table order (the board panel's choices). */
export function nextStatuses(from: unknown): readonly IdeaStatus[] {
  const s = statusOf(from);
  return s ? IDEA_TRANSITIONS[s] : [];
}

export function canTransition(from: unknown, to: unknown): boolean {
  const t = statusOf(to);
  return !!t && nextStatuses(from).includes(t);
}

/** Does a note have to come with this change? */
export function noteRequired(to: unknown): boolean {
  return statusOf(to) === "declined";
}

/**
 * The reversals: a recorded outcome the board takes back. approved → done is
 * not one (it carries the approval forward); approved → declined and
 * done → approved are.
 */
export const IDEA_REVERSALS: readonly (readonly [IdeaOutcomeStatus, IdeaOutcomeStatus])[] = [
  ["approved", "declined"],
  ["done", "approved"],
];

/** A reversal: one recorded outcome replaced by another. */
export function isReversal(from: unknown, to: unknown): boolean {
  return IDEA_REVERSALS.some(([f, t]) => f === from && t === to);
}

export type IdeaLedgerEventType = "idea_approved" | "idea_declined" | "idea_done" | "idea_reconsidered";

/** Reopening a declined idea for review: the one move to a non-outcome the ledger records (Decided 9). */
export function isReconsideration(from: unknown, to: unknown): boolean {
  return from === "declined" && to === "under_review";
}

/**
 * The ledger row a change writes, if any: the new status's event, and the
 * outcome it replaces on a reversal (null otherwise). declined → under_review
 * is `idea_reconsidered`, replacing `declined`. Any other move to submitted,
 * under_review or voting writes none (the decision writes its own on close).
 */
export function ideaLedgerOutcome(
  from: unknown,
  to: unknown
): { readonly eventType: IdeaLedgerEventType; readonly replaces: IdeaOutcomeStatus | null } | null {
  if (!canTransition(from, to)) return null;
  if (isReconsideration(from, to)) return { eventType: "idea_reconsidered", replaces: "declined" };
  if (!isOutcomeStatus(to)) return null;
  return { eventType: IDEA_LEDGER_EVENTS[to], replaces: isReversal(from, to) ? (from as IdeaOutcomeStatus) : null };
}

export type StatusRefusal =
  | "unknown_status"
  | "unchanged"
  | "not_allowed"
  | "note_required"
  | "note_too_long"
  | "no_decision"
  | "decision_not_open";

export type StatusChangeDecision =
  | { readonly ok: true; readonly from: IdeaStatus; readonly to: IdeaStatus; readonly note: string | null }
  | { readonly ok: false; readonly reason: StatusRefusal };

/**
 * Check a status change against the table. `source`: `run` is the status
 * route (whoever runs ideas); `decision_open` is the open route moving a
 * linked idea, which is how `voting` is meant to be reached. By hand,
 * `voting` also needs `decisionStatus` to be `open` (the linked decision's
 * status as read with the idea).
 */
export function decideStatusChange(input: {
  readonly from: unknown;
  readonly to: unknown;
  readonly note?: unknown;
  readonly hasDecision: boolean;
  /** The linked decision's status: draft, open or closed. */
  readonly decisionStatus?: string | null;
  readonly source?: "run" | "decision_open";
}): StatusChangeDecision {
  const from = statusOf(input.from);
  const to = statusOf(input.to);
  if (!from || !to) return { ok: false, reason: "unknown_status" };
  if (from === to) return { ok: false, reason: "unchanged" };
  if (!canTransition(from, to)) return { ok: false, reason: "not_allowed" };
  if (to === "voting" && !input.hasDecision) return { ok: false, reason: "no_decision" };
  if (to === "voting" && input.source !== "decision_open" && input.decisionStatus !== "open") return { ok: false, reason: "decision_not_open" };
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (note.length > MAX_STATUS_NOTE_LENGTH) return { ok: false, reason: "note_too_long" };
  if (noteRequired(to) && !note) return { ok: false, reason: "note_required" };
  return { ok: true, from, to, note: note || null };
}

/** Does a decision opening move an idea in this status to `voting`? */
export function movesToVotingOnOpen(from: unknown): boolean {
  return canTransition(from, "voting");
}

/** The member-facing words for a refusal. */
export const STATUS_REFUSAL_TEXT: Record<StatusRefusal, string> = {
  unknown_status: "That is not a status an idea can have.",
  unchanged: "The idea already has that status.",
  not_allowed: "An idea cannot move to that status from where it is.",
  note_required: "Say why the idea is not going ahead.",
  note_too_long: `A note is at most ${MAX_STATUS_NOTE_LENGTH} characters.`,
  no_decision: "Put the idea to a vote first: it moves to voting when its decision opens.",
  decision_not_open: "The idea's decision is not open. It moves to voting when the decision opens; once closed, mark the idea approved or declined.",
};
