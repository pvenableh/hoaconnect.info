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
 * The Property Manager policy's comment read and create leave meetings out
 * too. That read is scoped to the communities where the manager holds the
 * inquiries grant and filters nothing else, so it reached every meeting's
 * thread, internal notes included, whatever the meeting's audience and
 * whether or not the manager holds the meetings grant. A manager who works
 * meetings reads and writes them through the routes, as every viewer does.
 * The HOA Admin policy keeps its comment rules: an admin works meetings.
 *
 * Pure: no Directus.
 */
import { branchKind, guard, splitCombined } from "./shared-write-validations";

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
 * A `kind` policy's hoa_comments rule with meetings left out, or null when it
 * already leaves them out (or is not a read or a create). A read narrows its
 * item filter; a create its validation, and inside a combined validation
 * (shared-write-validations.ts) only that policy's own branch, so another
 * policy's branch is not touched and alignSharedWrites keeps the combination.
 */
export function narrowCommentRule(
  rule: { action: string; permissions: unknown; validation: unknown },
  kind: "member" | "manager"
): { permissions?: unknown; validation?: unknown } | null {
  if (rule.action === "read") {
    const permissions = andNotAMeeting(rule.permissions);
    return json(permissions) === json(rule.permissions) ? null : { permissions };
  }
  if (rule.action === "create") {
    const parts = splitCombined(rule.validation);
    const validation = !parts
      ? andNotAMeeting(rule.validation)
      : {
          _or: [
            kind === "member" ? andNotAMeeting(parts.member) : parts.member,
            ...parts.branches.map((b) => guard(kind === "manager" && branchKind(b) === "manager" ? andNotAMeeting(b) : b)),
          ],
        };
    return json(validation) === json(rule.validation) ? null : { validation };
  }
  return null;
}

/** The HOA Member hoa_comments rule with meetings left out (narrowCommentRule). */
export const narrowMemberCommentRule = (rule: { action: string; permissions: unknown; validation: unknown }) => narrowCommentRule(rule, "member");
