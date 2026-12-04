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
 * Decisions (docs/spec-decisions.md, step 6) are the same: a decision's thread
 * is its audience's, read and written through /api/org/polls/:id/comments, so
 * both rules leave `target_collection = hoa_polls` out as well (NOT_A_DECISION).
 *
 * Ideas (docs/spec-ideas.md) likewise: an idea's thread goes through
 * /api/org/ideas/:id/comments, which hides a hidden idea's thread and keeps
 * its comment count, so both rules leave `hoa_ideas` out too (NOT_AN_IDEA).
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

/** The clause that keeps a comment read and create off decisions (hoa_polls). */
export const NOT_A_DECISION = { target_collection: { _neq: "hoa_polls" } } as const;

/** The clause that keeps a comment read and create off ideas (hoa_ideas). */
export const NOT_AN_IDEA = { target_collection: { _neq: "hoa_ideas" } } as const;

/** Every target whose thread goes through its own routes, so no comment rule reaches it. */
export const ROUTED_THREAD_CLAUSES = [NOT_A_MEETING, NOT_A_DECISION, NOT_AN_IDEA] as const;

const json = (v: unknown) => JSON.stringify(v ?? null);
const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v as object).length);

/** `filter` and `clause`. Unchanged when it already holds the clause. */
function andNot(filter: unknown, clause: object): unknown {
  if (json(filter).includes(json(clause))) return filter;
  if (isEmpty(filter)) return { ...clause };
  const f = filter as Record<string, unknown>;
  if (Object.keys(f).length === 1 && Array.isArray(f._and)) return { _and: [...f._and, clause] };
  return { _and: [filter, clause] };
}

/** `filter` and NOT_A_MEETING. Unchanged when it already holds the clause. */
export const andNotAMeeting = (filter: unknown): unknown => andNot(filter, NOT_A_MEETING);

/** `filter` and every ROUTED_THREAD_CLAUSES clause it does not hold yet, in order. */
export const andNotARoutedThread = (filter: unknown): unknown => ROUTED_THREAD_CLAUSES.reduce<unknown>((f, c) => andNot(f, c), filter);

/**
 * A `kind` policy's hoa_comments rule with meetings and decisions left out, or null when it
 * already leaves both out (or is not a read or a create). A rule that already
 * leaves meetings out (183c59e8, applied) only gains NOT_A_DECISION. A read narrows its
 * item filter; a create its validation, and inside a combined validation
 * (shared-write-validations.ts) only that policy's own branch, so another
 * policy's branch is not touched and alignSharedWrites keeps the combination.
 */
export function narrowCommentRule(
  rule: { action: string; permissions: unknown; validation: unknown },
  kind: "member" | "manager"
): { permissions?: unknown; validation?: unknown } | null {
  if (rule.action === "read") {
    const permissions = andNotARoutedThread(rule.permissions);
    return json(permissions) === json(rule.permissions) ? null : { permissions };
  }
  if (rule.action === "create") {
    const parts = splitCombined(rule.validation);
    const validation = !parts
      ? andNotARoutedThread(rule.validation)
      : {
          _or: [
            kind === "member" ? andNotARoutedThread(parts.member) : parts.member,
            ...parts.branches.map((b) => guard(kind === "manager" && branchKind(b) === "manager" ? andNotARoutedThread(b) : b)),
          ],
        };
    return json(validation) === json(rule.validation) ? null : { validation };
  }
  return null;
}

/** The HOA Member hoa_comments rule with meetings left out (narrowCommentRule). */
export const narrowMemberCommentRule = (rule: { action: string; permissions: unknown; validation: unknown }) => narrowCommentRule(rule, "member");
