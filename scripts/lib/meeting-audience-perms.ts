/**
 * The HOA Member policy and a meeting's audience (docs/spec-meeting-audience.md).
 *
 * A meeting's `target_audience` is who may see it, and Directus cannot express
 * residency in a permission filter. So the HOA Member policy reads none of a
 * meeting's rows: not the meeting, its attendees or its attachment links, and
 * not the comments on it (hoa_comments is polymorphic, so a comment cannot be
 * tied to its meeting's audience either). Members reach all of it through
 * /api/org/meetings/* and the asset proxy, which apply the audience.
 *
 * The HOA Admin and Property Manager roles also carry this policy; their own
 * policies keep their meeting rules, so this takes nothing from them.
 *
 * Pure: no Directus.
 */
import { splitCombined } from "./shared-write-validations";

/** HOA Member rules on these collections are removed, whatever the action. */
export const MEMBER_MEETING_COLLECTIONS = ["hoa_meetings", "hoa_meeting_attendees", "hoa_meetings_files"] as const;

export function isRemovedMemberMeetingRule(collection: string): boolean {
  return (MEMBER_MEETING_COLLECTIONS as readonly string[]).includes(collection);
}

/** The clause that keeps a member's comment read and create off meetings. */
export const NOT_A_MEETING = { target_collection: { _neq: "hoa_meetings" } } as const;

const json = (v: unknown) => JSON.stringify(v ?? null);
const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v as object).length);
const holdsClause = (v: unknown) => json(v).includes(json(NOT_A_MEETING));

/** `filter` and NOT_A_MEETING. Unchanged when it already holds the clause. */
export function andNotAMeeting(filter: unknown): unknown {
  if (holdsClause(filter)) return filter;
  if (isEmpty(filter)) return { ...NOT_A_MEETING };
  const f = filter as Record<string, unknown>;
  if (Object.keys(f).length === 1 && Array.isArray(f._and)) return { _and: [...f._and, NOT_A_MEETING] };
  return { _and: [filter, NOT_A_MEETING] };
}

/**
 * The HOA Member hoa_comments rule with meetings left out, or null when it
 * already leaves them out (or is not a read or a create). A read narrows its
 * item filter; a create its validation, and inside a combined validation
 * (shared-write-validations.ts) only the member's branch, so an admin's
 * branch is not touched and alignSharedWrites keeps the combination.
 */
export function narrowMemberCommentRule(rule: { action: string; permissions: unknown; validation: unknown }): { permissions?: unknown; validation?: unknown } | null {
  if (rule.action === "read") {
    const permissions = andNotAMeeting(rule.permissions);
    return json(permissions) === json(rule.permissions) ? null : { permissions };
  }
  if (rule.action === "create") {
    const parts = splitCombined(rule.validation);
    const validation = parts
      ? { _or: [andNotAMeeting(parts.member), ...(rule.validation as { _or: unknown[] })._or.slice(1)] }
      : andNotAMeeting(rule.validation);
    return json(validation) === json(rule.validation) ? null : { validation };
  }
  return null;
}
