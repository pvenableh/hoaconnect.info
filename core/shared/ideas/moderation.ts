/**
 * Reports, hiding and the moderation section (docs/spec-ideas.md,
 * "Moderation"; Decided 2: shown at once, reported after).
 *
 * - A member reports an idea they can see that is not theirs and not hidden
 *   (`canReportIdea`), with a reason and optional details. One OPEN report per
 *   (idea, reporter): the row id is a UUIDv5 of (idea, reporter, round), and
 *   the round is how many of the reporter's reports on that idea are already
 *   resolved, so a second click on an open report is the same row, and a new
 *   report after a dismissal is a new one.
 * - Whoever runs ideas dismisses a report (the idea stays) or hides the idea
 *   with a reason; hiding resolves every open report on it as actioned.
 *   Unhiding is allowed. Both write a history row.
 *
 * **History rows for hide and unhide.** `hoa_idea_events` has no kind column,
 * and moderation is not a status change, so a hide or unhide row keeps the
 * status (from = to) and says what happened in its note. Members other than
 * the author never see these rows (`isModerationEvent`, view.ts): an idea
 * shown again should not carry the reason it was hidden to the whole board.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { canReportIdea, isIdeaAuthor, type IdeaViewer } from "./access";
import {
  IDEA_REPORT_REASONS,
  MAX_HIDDEN_REASON_LENGTH,
  MAX_REPORT_DETAILS_LENGTH,
  MAX_RESOLUTION_NOTE_LENGTH,
  type IdeaReportReason,
  type IdeaRow,
} from "./records";

const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "");

// ── Hide and unhide ─────────────────────────────────────────────────────────

export type HideRefusal = "reason_required" | "reason_too_long";

/** The reason a moderator gives for hiding: required, at most 300 characters. */
export function checkHideReason(raw: unknown): { readonly ok: true; readonly reason: string } | { readonly ok: false; readonly refusal: HideRefusal } {
  const reason = text(raw);
  if (!reason) return { ok: false, refusal: "reason_required" };
  if (reason.length > MAX_HIDDEN_REASON_LENGTH) return { ok: false, refusal: "reason_too_long" };
  return { ok: true, reason };
}

export const HIDE_REFUSAL_TEXT: Record<HideRefusal, string> = {
  reason_required: "Say why the idea is being hidden. Its author is told.",
  reason_too_long: `A reason is at most ${MAX_HIDDEN_REASON_LENGTH} characters.`,
};

export const HIDDEN_NOTE_PREFIX = "Hidden: ";
export const UNHIDDEN_NOTE = "Shown again";

export function hideEventNote(reason: string): string {
  return `${HIDDEN_NOTE_PREFIX}${reason}`;
}

/** A hide or unhide row: it keeps the status. */
export function isModerationEvent(e: { readonly from_status?: unknown; readonly to_status?: unknown } | null | undefined): boolean {
  return !!e && e.from_status != null && e.from_status === e.to_status;
}

// ── Reports ─────────────────────────────────────────────────────────────────

export function isReportReason(v: unknown): v is IdeaReportReason {
  return (IDEA_REPORT_REASONS as readonly string[]).includes(String(v));
}

/** The round of the reporter's next report on an idea: their reports on it already resolved. */
export function reportRound(myReports: readonly { readonly status?: unknown }[] | null | undefined): number {
  return (myReports ?? []).filter((r) => r?.status !== "open").length;
}

export type ReportRefusal = "not_allowed" | "own_idea" | "reason" | "details_too_long";

export type ReportDecision =
  | { readonly ok: true; readonly reason: IdeaReportReason; readonly details: string | null; readonly round: number }
  /** The reporter already has an open report on it: the page shows it as reported, nothing is written. */
  | { readonly ok: true; readonly already: true; readonly reportId: string }
  | { readonly ok: false; readonly refusal: ReportRefusal };

/**
 * Report an idea. `myReports`: the caller's reports on this idea (any status),
 * with their ids.
 */
export function decideReport(
  idea: IdeaRow,
  viewer: IdeaViewer,
  input: { readonly reason: unknown; readonly details?: unknown },
  myReports: readonly { readonly id?: unknown; readonly status?: unknown }[] | null | undefined
): ReportDecision {
  if (isIdeaAuthor(idea, viewer)) return { ok: false, refusal: "own_idea" };
  if (!canReportIdea(idea, viewer)) return { ok: false, refusal: "not_allowed" };
  const open = (myReports ?? []).find((r) => r?.status === "open");
  if (open?.id) return { ok: true, already: true, reportId: String(open.id) };
  if (!isReportReason(input.reason)) return { ok: false, refusal: "reason" };
  const details = text(input.details);
  if (details.length > MAX_REPORT_DETAILS_LENGTH) return { ok: false, refusal: "details_too_long" };
  return { ok: true, reason: input.reason, details: details || null, round: reportRound(myReports) };
}

export const REPORT_REFUSAL_TEXT: Record<ReportRefusal, string> = {
  not_allowed: "Only active members can report an idea they can see.",
  own_idea: "You cannot report your own idea. You can delete it while no one has supported or commented on it.",
  reason: "Choose why you are reporting this idea.",
  details_too_long: `Details are at most ${MAX_REPORT_DETAILS_LENGTH} characters.`,
};

export const REPORT_REASON_LABELS: Record<IdeaReportReason, string> = {
  spam: "Spam",
  offensive: "Offensive",
  personal: "Personal information",
  duplicate: "Duplicate",
  other: "Other",
};

/** A dismissal's note: optional, at most 1 000 characters. Null when it is too long. */
export function resolutionNote(raw: unknown): { readonly ok: true; readonly note: string | null } | { readonly ok: false } {
  const note = text(raw);
  if (note.length > MAX_RESOLUTION_NOTE_LENGTH) return { ok: false };
  return { ok: true, note: note || null };
}

// ── The moderation section ──────────────────────────────────────────────────

export interface IdeaReportOut {
  readonly id: string;
  readonly status: "open" | "dismissed" | "actioned";
  readonly reason: IdeaReportReason | null;
  readonly reasonLabel: string;
  readonly details: string | null;
  readonly createdAt: string | null;
  readonly idea: { readonly id: string; readonly title: string; readonly status: string | null; readonly isHidden: boolean } | null;
  readonly reporter: { readonly id: string; readonly name: string } | null;
  /** The report is against the viewer's own idea: the reporter is withheld. */
  readonly ownIdea: boolean;
  /** May the viewer dismiss it? Not a non-admin runner on their own idea. */
  readonly canDismiss: boolean;
  readonly resolution: {
    readonly note: string | null;
    readonly at: string | null;
    readonly by: { readonly id: string; readonly name: string } | null;
  } | null;
}

function person(u: any): { id: string; name: string } | null {
  if (!u) return null;
  const id = typeof u === "string" ? u : u.id;
  if (!id) return null;
  const name = typeof u === "object" ? [u.first_name, u.last_name].map((s: unknown) => String(s ?? "").trim()).filter(Boolean).join(" ") : "";
  return { id: String(id), name: name || "A member" };
}

/**
 * Who reads a report. A runner whose own idea was reported never learns who
 * reported it (a neighbour should not fear the author), and only an admin may
 * dismiss a report on their own idea: anyone else leaves it to another runner.
 * The admin exception keeps a community whose only runner is its admin from
 * being stuck with a report it cannot close.
 */
export interface ReportReader {
  readonly userId: string | null;
  readonly admin: boolean;
}

/** One report row (read with the idea's title and the reporter's and resolver's names) for the moderation section. */
export function ideaReportOut(row: any, reader?: ReportReader): IdeaReportOut {
  const author = row?.idea && typeof row.idea === "object" ? (typeof row.idea.user_created === "object" ? row.idea.user_created?.id : row.idea.user_created) : null;
  const ownIdea = !!reader?.userId && !!author && String(author) === reader.userId;
  const status = row?.status === "dismissed" || row?.status === "actioned" ? row.status : "open";
  const reason: IdeaReportReason | null = isReportReason(row?.reason) ? row.reason : null;
  const idea = row?.idea && typeof row.idea === "object" && row.idea.id
    ? { id: String(row.idea.id), title: String(row.idea.title ?? ""), status: row.idea.status ?? null, isHidden: row.idea.is_hidden === true }
    : null;
  return {
    id: String(row?.id),
    status,
    reason,
    reasonLabel: reason ? REPORT_REASON_LABELS[reason] : "Other",
    details: row?.details ?? null,
    createdAt: row?.date_created ?? null,
    idea,
    reporter: ownIdea ? null : person(row?.reporter),
    ownIdea,
    canDismiss: status === "open" && (!ownIdea || reader?.admin === true),
    resolution: status === "open" ? null : { note: row?.resolution_note ?? null, at: row?.resolved_at ?? null, by: person(row?.resolved_by) },
  };
}

/** Open reports first, then newest first. A copy. */
export function sortReports<T extends { readonly status: string; readonly createdAt: string | null }>(rows: readonly T[]): T[] {
  return rows.slice().sort((a, b) => {
    const open = Number(b.status === "open") - Number(a.status === "open");
    if (open) return open;
    return String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? ""));
  });
}
