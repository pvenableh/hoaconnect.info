/**
 * Ideas (docs/spec-ideas.md, "The records"): the statuses, choices and limits
 * the schema script, the routes and the pages share, the row shapes the pure
 * modules read, and the names the deterministic row ids are made from.
 *
 * The row shapes are the generated ones (HoaIdea, HoaIdeaCategory, …),
 * narrowed: callers read narrow `fields` lists.
 *
 * Pure: no Directus, no H3, no clock. The UUIDv5 itself is made on the server
 * (core/server/utils/idea-ids.ts, node:crypto); the NAME it hashes is here, so
 * a test can pin it without a database.
 */
import type { HoaIdea, HoaIdeaCategory } from "../../types/directus";

export const IDEA_STATUSES = ["submitted", "under_review", "voting", "approved", "declined", "done"] as const;
export type IdeaStatus = (typeof IDEA_STATUSES)[number];

export const IDEA_REPORT_REASONS = ["spam", "offensive", "personal", "duplicate", "other"] as const;
export type IdeaReportReason = (typeof IDEA_REPORT_REASONS)[number];

export const IDEA_REPORT_STATUSES = ["open", "dismissed", "actioned"] as const;
export type IdeaReportStatus = (typeof IDEA_REPORT_STATUSES)[number];

// ── Limits (route-checked; the columns only hold them) ──────────────────────

export const MAX_IDEA_TITLE_LENGTH = 140;
export const MAX_IDEA_BODY_LENGTH = 5_000;
export const MAX_STATUS_NOTE_LENGTH = 1_000;
export const MAX_HIDDEN_REASON_LENGTH = 300;
export const MAX_REPORT_DETAILS_LENGTH = 1_000;
export const MAX_RESOLUTION_NOTE_LENGTH = 1_000;
export const MAX_IDEA_IMAGES = 4;
export const MAX_IDEA_IMAGE_BYTES = 4 * 1024 * 1024;
/** New ideas per member per day (rate-limit.ts). */
export const MAX_IDEAS_PER_DAY = 5;
export const MAX_CATEGORY_LABEL_LENGTH = 60;
export const MAX_ACTIVE_CATEGORIES = 20;

/** What members see in place of an anonymous idea's author. */
export const ANONYMOUS_AUTHOR_LABEL = "A neighbour";

// ── Row shapes ───────────────────────────────────────────────────────────────

/** Where a relation may come back expanded, the generated types say `T | string`. */
export type Ref = string | { readonly id?: string | null } | null | undefined;

/** The id of a relation, expanded or not. */
export function refId(ref: unknown): string | null {
  if (typeof ref === "string") return ref || null;
  if (ref && typeof ref === "object" && typeof (ref as { id?: unknown }).id === "string") {
    return ((ref as { id: string }).id) || null;
  }
  return null;
}

/** An idea, as the pure rules read it. */
export type IdeaRow = Pick<HoaIdea, "status" | "is_hidden" | "is_anonymous"> & {
  readonly user_created?: Ref | HoaIdea["user_created"];
};

export type IdeaCategoryRow = Pick<HoaIdeaCategory, "id" | "label" | "archived"> & {
  readonly sort?: number | null;
};

/** A status as stored, or null when the column holds something this build does not know. */
export function statusOf(value: unknown): IdeaStatus | null {
  return (IDEA_STATUSES as readonly string[]).includes(String(value)) ? (value as IdeaStatus) : null;
}

// ── Names for the UUIDv5 row ids (core/server/utils/idea-ids.ts) ────────────
// Never change one: ids already written depend on it.

/** A community's default category: two first reads at once write one set. */
export function categorySeedName(orgId: string, key: string): string {
  return `idea-category:${orgId}:${key}`;
}

/** A member's support: a double click cannot support twice. */
export function supportName(ideaId: string, memberId: string): string {
  return `idea-support:${ideaId}:member:${memberId}`;
}

/**
 * A reporter's report: one OPEN report per (idea, reporter). `round` counts
 * that reporter's earlier, resolved reports on the idea (0 for the first), so
 * a report made after one was dismissed gets its own id while two clicks on
 * the same open one still collide.
 */
export function reportName(ideaId: string, reporterUserId: string, round = 0): string {
  return `idea-report:${ideaId}:reporter:${reporterUserId}:${round}`;
}

/**
 * The name behind a status change's history row id: the idea, the move and the
 * time the status it leaves was set. Two requests making the same change at
 * once make the same id, so the second fails as a duplicate before it writes
 * the status, the ledger row or a notice; a later, legitimate repeat of the
 * same move leaves a different status time and gets a new id.
 */
export function statusEventName(ideaId: string, from: string, to: string, since: string | null | undefined): string {
  return `idea-status:${ideaId}:${from}>${to}:${since ?? ""}`;
}
