/**
 * Who may run, see, submit, support, edit, delete and report ideas
 * (docs/spec-ideas.md, "Who sees what"; Decided 1–4).
 *
 *   run      admin, a board seat, whoever works `feedback` (a manager with the
 *            grant, a helper or committee holding it): the Decisions set.
 *            Changes a status, hides, resolves reports, puts to a vote, starts
 *            or links a project, sets an idea's category, edits the
 *            community's categories, sees who supports.
 *   see      whoever runs sees every idea, hidden ones included. An active
 *            member sees every idea that is not hidden, in any status, and
 *            their own even when hidden. A pending, inactive or archived
 *            membership sees nothing.
 *   submit   every active member: owners, tenants, and a board seat or manager
 *            with no residency (a suggestion, not a vote).
 *   support  whoever may submit, once per idea, withdrawable, while the idea is
 *            submitted, under review or voting. Not their own, not a hidden one.
 *   author   edits title, body, category, anonymity and images, and deletes,
 *            while the idea is `submitted` with no supports and no comments
 *            from anyone else. After that it belongs to the discussion.
 *   delete   whoever runs ideas, only while the idea is `submitted` or
 *            `under_review` and has never reached a ledger outcome; after
 *            that it is the community's record, and a runner hides it instead.
 *   report   an active member, on an idea they can see that is not theirs and
 *            not hidden.
 *
 * **Anonymous ideas.** A member who is not the author and does not run ideas
 * never receives the author: `redactIdeaAuthor` drops `user_created` and
 * `user_updated` before the row leaves the server, and the page shows
 * ANONYMOUS_AUTHOR_LABEL.
 *
 * Pure: no Directus, no H3, no clock.
 */
import type { RoleContext } from "../roles/role-context";
import { ANONYMOUS_AUTHOR_LABEL, refId, statusOf, type IdeaRow, type IdeaStatus } from "./records";
import { SUPPORTABLE_STATUSES, isOutcomeStatus } from "./status";

/** The caller as ideas see them, in ONE community. */
export interface IdeaViewer {
  /** Admin, board seat, or works `feedback`. */
  readonly runs: boolean;
  /** Holds an ACTIVE membership here; pending, inactive and archived are not. */
  readonly active: boolean;
  /** The caller's account: an idea's author is its `user_created`. */
  readonly userId: string | null;
  /** The caller's `hoa_members` row here: a support is by member. */
  readonly memberId: string | null;
}

/** The viewer from a resolved role context and the session's user id. */
export function ideaViewerOf(ctx: RoleContext, userId: string | null): IdeaViewer {
  return {
    runs: ctx.hats.admin || ctx.hats.board || ctx.areas.feedback?.canWork === true,
    active: ctx.active,
    userId: userId || null,
    memberId: ctx.membershipId,
  };
}

/** Change a status, hide, resolve reports, put to a vote, edit categories, see supporters. */
export function canRunIdeas(viewer: IdeaViewer): boolean {
  return viewer.runs;
}

/** May the viewer read the community's ideas at all? Otherwise 403. */
export function canSeeIdeas(viewer: IdeaViewer): boolean {
  return viewer.runs || viewer.active;
}

/** Is the viewer this idea's author? */
export function isIdeaAuthor(idea: Pick<IdeaRow, "user_created">, viewer: IdeaViewer): boolean {
  const author = refId(idea.user_created);
  return !!author && !!viewer.userId && author === viewer.userId;
}

/** May the viewer see this idea? Hidden: its author and whoever runs ideas. */
export function canSeeIdea(idea: IdeaRow, viewer: IdeaViewer): boolean {
  if (viewer.runs) return true;
  if (!viewer.active) return false;
  if (idea.is_hidden !== true) return true;
  return isIdeaAuthor(idea, viewer);
}

/** Share an idea: every active member, residency or not. */
export function canSubmitIdea(viewer: IdeaViewer): boolean {
  return viewer.active && !!viewer.memberId;
}

/** Comment and react on an idea's thread (internal notes are the runners', commentCapabilities). */
export function canCommentOnIdea(idea: IdeaRow, viewer: IdeaViewer): boolean {
  return viewer.active && canSeeIdea(idea, viewer);
}

export type SupportRefusal = "inactive" | "not_visible" | "hidden" | "own_idea" | "not_open" | "already" | "not_supported";

export type SupportDecision = { readonly ok: true } | { readonly ok: false; readonly reason: SupportRefusal };

function supportOpen(idea: IdeaRow, viewer: IdeaViewer): SupportDecision {
  if (!canSubmitIdea(viewer)) return { ok: false, reason: "inactive" };
  if (!canSeeIdea(idea, viewer)) return { ok: false, reason: "not_visible" };
  if (idea.is_hidden === true) return { ok: false, reason: "hidden" };
  if (isIdeaAuthor(idea, viewer)) return { ok: false, reason: "own_idea" };
  const status = statusOf(idea.status);
  if (!status || !SUPPORTABLE_STATUSES.includes(status)) return { ok: false, reason: "not_open" };
  return { ok: true };
}

/** May the viewer support this idea? The button shows when this or `decideWithdrawSupport` is ok. */
export function canSupportIdea(idea: IdeaRow, viewer: IdeaViewer): boolean {
  return supportOpen(idea, viewer).ok;
}

/**
 * Support an idea. `supports`: the viewer already supports it. The route is
 * idempotent (the row id is a UUIDv5 of idea and member), so `already` is an
 * answer for the page, not an error to show.
 */
export function decideSupport(idea: IdeaRow, viewer: IdeaViewer, supports: boolean): SupportDecision {
  const open = supportOpen(idea, viewer);
  if (!open.ok) return open;
  return supports ? { ok: false, reason: "already" } : { ok: true };
}

/**
 * Withdraw a support: under the same rules as giving one, so the count an
 * outcome is recorded with stays put once the idea is approved, declined or
 * done.
 */
export function decideWithdrawSupport(idea: IdeaRow, viewer: IdeaViewer, supports: boolean): SupportDecision {
  const open = supportOpen(idea, viewer);
  if (!open.ok) return open;
  return supports ? { ok: true } : { ok: false, reason: "not_supported" };
}

/** Who supports an idea, by name: whoever runs ideas, no one else. */
export function seesSupporters(viewer: IdeaViewer): boolean {
  return viewer.runs;
}

/** What the author's edit window reads besides the idea. */
export interface IdeaActivity {
  readonly supportCount: number;
  /** Comments on the idea by anyone but its author. */
  readonly othersComments: number;
  /**
   * The idea has reached a ledger outcome at some point (its history holds a
   * move to approved, declined or done): see `hadLedgerOutcome`.
   */
  readonly hadOutcome?: boolean;
}

/** Has any history row moved the idea to an outcome (a ledger row was written)? */
export function hadLedgerOutcome(events: readonly { readonly to_status?: unknown }[] | null | undefined): boolean {
  return (events ?? []).some((e) => isOutcomeStatus(e?.to_status));
}

/** The statuses a runner may still delete an idea in (with no ledger outcome behind it). */
export const RUNNER_DELETABLE_STATUSES: readonly IdeaStatus[] = ["submitted", "under_review"];

/**
 * Is the author's edit window open? `submitted`, no supports, no comments from
 * anyone else, and the author still an active member.
 */
export function authorWindowOpen(idea: IdeaRow, viewer: IdeaViewer, activity: IdeaActivity): boolean {
  if (!viewer.active || !isIdeaAuthor(idea, viewer)) return false;
  if (statusOf(idea.status) !== "submitted") return false;
  return activity.supportCount <= 0 && activity.othersComments <= 0;
}

export const AUTHOR_EDITABLE_FIELDS = ["title", "body", "category", "is_anonymous"] as const;
export const RUNNER_EDITABLE_FIELDS = ["category"] as const;
export type IdeaEditableField = (typeof AUTHOR_EDITABLE_FIELDS)[number];

/** The fields the viewer may PATCH on this idea (empty: none). */
export function editableIdeaFields(idea: IdeaRow, viewer: IdeaViewer, activity: IdeaActivity): readonly IdeaEditableField[] {
  if (authorWindowOpen(idea, viewer, activity)) return AUTHOR_EDITABLE_FIELDS;
  if (viewer.runs) return RUNNER_EDITABLE_FIELDS;
  return [];
}

/** Add or remove an image: the author while the window is open, or whoever runs ideas. */
export function canEditIdeaImages(idea: IdeaRow, viewer: IdeaViewer, activity: IdeaActivity): boolean {
  return viewer.runs || authorWindowOpen(idea, viewer, activity);
}

export type DeleteRefusal = "not_deletable" | "on_record";

/**
 * Delete the idea (with its images, supports, reports, events and comments):
 * its author while the window is open; whoever runs ideas while it is
 * `submitted` or `under_review` and has no ledger outcome behind it. Past
 * that a runner is refused with `on_record` (hide it instead); anyone else
 * with `not_deletable`.
 */
export function decideDeleteIdea(
  idea: IdeaRow,
  viewer: IdeaViewer,
  activity: IdeaActivity
): { readonly ok: true } | { readonly ok: false; readonly reason: DeleteRefusal } {
  if (authorWindowOpen(idea, viewer, activity)) return { ok: true };
  if (!viewer.runs) return { ok: false, reason: "not_deletable" };
  const status = statusOf(idea.status);
  if (!status || !RUNNER_DELETABLE_STATUSES.includes(status) || activity.hadOutcome === true) return { ok: false, reason: "on_record" };
  return { ok: true };
}

export function canDeleteIdea(idea: IdeaRow, viewer: IdeaViewer, activity: IdeaActivity): boolean {
  return decideDeleteIdea(idea, viewer, activity).ok;
}

export const DELETE_REFUSAL_TEXT: Record<DeleteRefusal, string> = {
  not_deletable: "Once an idea has support or comments, only whoever runs ideas can remove it.",
  on_record: "This idea has been decided and is part of the community's record. Hide it instead of deleting it.",
};

/** Report an idea: an active member, on one they see, not theirs, not already hidden. */
export function canReportIdea(idea: IdeaRow, viewer: IdeaViewer): boolean {
  if (!viewer.active || idea.is_hidden === true) return false;
  return canSeeIdea(idea, viewer) && !isIdeaAuthor(idea, viewer);
}

/** Start a project from an approved idea: running ideas AND project write access (Decided 8). */
export function canStartProject(idea: IdeaRow, viewer: IdeaViewer, projectWrite: boolean): boolean {
  return viewer.runs && projectWrite && statusOf(idea.status) === "approved";
}

/** Link an existing project: running ideas is enough, on an approved or done idea. */
export function canLinkProject(idea: IdeaRow, viewer: IdeaViewer): boolean {
  const s = statusOf(idea.status);
  return viewer.runs && (s === "approved" || s === "done");
}

// ── The author, as the viewer may have it ───────────────────────────────────

/** How the page shows the author: by name, as "A neighbour", or as "You". */
export type IdeaAuthorShown = "named" | "anonymous" | "self";

export function ideaAuthorShown(idea: IdeaRow, viewer: IdeaViewer): IdeaAuthorShown {
  if (isIdeaAuthor(idea, viewer)) return "self";
  if (idea.is_anonymous === true && !viewer.runs) return "anonymous";
  return "named";
}

/** May the viewer receive the author's identity at all? */
export function mayKnowIdeaAuthor(idea: IdeaRow, viewer: IdeaViewer): boolean {
  return ideaAuthorShown(idea, viewer) !== "anonymous";
}

/**
 * The row as it may leave the server for this viewer: an anonymous idea's
 * `user_created` and `user_updated` are removed (not nulled: an absent key
 * cannot be mistaken for "no author") for anyone who is not its author and
 * does not run ideas. A copy; the input is not changed.
 */
export function redactIdeaAuthor<T extends IdeaRow & { readonly user_updated?: unknown }>(
  row: T,
  viewer: IdeaViewer
): T {
  if (mayKnowIdeaAuthor(row, viewer)) return { ...row };
  const { user_created: _created, user_updated: _updated, ...rest } = row;
  return rest as T;
}

/** The name to show: the author's when the viewer may know it, otherwise "A neighbour". */
export function ideaAuthorLabel(idea: IdeaRow, viewer: IdeaViewer, authorName: string | null | undefined): string {
  if (!mayKnowIdeaAuthor(idea, viewer)) return ANONYMOUS_AUTHOR_LABEL;
  return (authorName ?? "").trim() || "A member";
}

/** The member-facing words for a refusal. */
export const SUPPORT_REFUSAL_TEXT: Record<SupportRefusal, string> = {
  inactive: "Only active members support ideas.",
  not_visible: "That idea is not available.",
  hidden: "This idea has been hidden.",
  own_idea: "You cannot support your own idea.",
  not_open: "Support closes once the board has decided an idea.",
  already: "You already support this idea.",
  not_supported: "You do not support this idea.",
};
