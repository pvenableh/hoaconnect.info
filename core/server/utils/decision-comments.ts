/**
 * Comments on a decision (docs/spec-decisions.md, "Pages": "Comments on the
 * decision use `hoa_comments`, with `hoa_polls` added to `commentCapabilities`
 * (members comment and react; internal notes for the board)").
 *
 * As on a meeting, the thread is the decision's audience's: a member who may
 * not see the decision (a draft, an audience that does not reach them) may not
 * read or write its thread either, and no Directus filter on a polymorphic
 * comment can say that. So every viewer reads and writes through
 * /api/org/polls/:id/comments with the app's token, the decision and its
 * comments read in ONE request with the caller's role context.
 *
 *   read      whoever runs decisions: every comment, internal and hidden;
 *             anyone else: no internal notes, a hidden comment only its author's
 *   comment   anyone who sees the decision and is an active member here, or runs it
 *   internal  whoever runs decisions
 *
 * A comment with `option_id` is a question on that option, or its answer
 * (core/shared/decisions/questions.ts): read with the decision, not here.
 */
import type { H3Event } from "h3";
import type { BatchSpec, ReadSpec } from "#core/server/utils/directus-graphql";
import { canSeeDecision, decisionViewerOf, type DecisionViewer } from "#core/shared/decisions/access";
import { MEETING_COMMENT_FIELDS } from "#core/server/utils/meeting-audience";
import { DECISION_FIELDS } from "#core/server/utils/decision-reads";

export const DECISION_COMMENT_TARGET = "hoa_polls";
/** With the option a question is about (core/shared/decisions/questions.ts). */
export const DECISION_COMMENT_FIELDS = [...MEETING_COMMENT_FIELDS, "option_id"] as const;

const idOf = (v: unknown): string | null =>
  !v ? null : typeof v === "string" ? v : typeof v === "object" && (v as any).id ? String((v as any).id) : null;

/** Every comment on one decision that is not deleted, oldest first. */
export function decisionCommentsSpec(orgId: string, pollId: string): ReadSpec {
  return {
    collection: "hoa_comments",
    filter: {
      organization: { _eq: orgId },
      target_collection: { _eq: DECISION_COMMENT_TARGET },
      target_id: { _eq: pollId },
      status: { _neq: "deleted" },
    },
    fields: [...DECISION_COMMENT_FIELDS],
    sort: ["date_created"],
    limit: 500,
  };
}

/** What a viewer reads of the thread: everything for whoever runs decisions; else no internal notes, and a hidden comment only its author's. */
export function decisionCommentsFor<T extends { is_internal?: boolean | null; is_hidden?: boolean | null; user_created?: unknown }>(
  rows: readonly T[],
  viewer: DecisionViewer,
  userId: string
): T[] {
  if (viewer.runs) return [...(rows ?? [])];
  return (rows ?? []).filter((c) => c.is_internal !== true && (c.is_hidden !== true || idOf(c.user_created) === userId));
}

/** May the viewer post on a decision they can see? Members comment; whoever runs it too. */
export function mayCommentOnDecision(viewer: DecisionViewer): boolean {
  return viewer.runs || viewer.active;
}

/** May the viewer post an internal note? The board's, and whoever runs decisions. */
export function mayPostDecisionNote(viewer: DecisionViewer): boolean {
  return viewer.runs;
}

/**
 * The decision (its audience fields) and `extra` reads, with the caller's role
 * context, in ONE request: 403 for someone with no membership here who does not
 * run decisions, 404 for a decision of another community or one the caller may
 * not see.
 */
export async function readDecisionThread<K extends string>(
  event: H3Event,
  orgId: string,
  pollId: string,
  extra: Record<K, BatchSpec>
): Promise<{ viewer: DecisionViewer; userId: string; poll: any; rows: Partial<Record<K, any[]>> }> {
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { context, allowed, rows } = await getRoleContextWith(event, orgId, {
    ...extra,
    dec_poll: {
      collection: "hoa_polls",
      filter: { id: { _eq: pollId }, organization: { _eq: orgId } },
      fields: DECISION_FIELDS.filter((f) => ["id", "kind", "status", "target_audience", "organization", "shared_at"].includes(f)),
      limit: 1,
    },
  } as Record<K | "dec_poll", BatchSpec>);
  const viewer = decisionViewerOf(context);
  if (!allowed && !viewer.runs) throw createError({ statusCode: 403, statusMessage: "This community's decisions are for its members." });
  const poll = (rows as any).dec_poll?.[0];
  if (!poll || !canSeeDecision(poll, viewer)) throw createError({ statusCode: 404, statusMessage: "No such decision in this community." });
  return { viewer, userId, poll, rows: rows as Partial<Record<K, any[]>> };
}
