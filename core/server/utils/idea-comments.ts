/**
 * Comments on an idea (docs/spec-ideas.md, "Who sees what" › Comment): as on
 * a decision (decision-comments.ts), the thread is the idea's audience's. A
 * hidden idea's thread is its author's and its runners', which no Directus
 * filter on a polymorphic comment can say, so every viewer reads and writes
 * through /api/org/ideas/:id/comments with the app's token, the idea and its
 * comments read in ONE request with the caller's role context.
 *
 *   read      whoever runs ideas: every comment, internal and hidden;
 *             anyone else: no internal notes, a hidden comment only its author's
 *   comment   an active member who sees the idea, or whoever runs ideas
 *   internal  whoever runs ideas
 *
 * `comment_count` on the idea is kept here: the public comments (not
 * deleted, not internal), recounted after every post, so a count that drifted
 * (a comment soft-deleted through Directus) is put right by the next one.
 *
 * An anonymous idea's author still comments under their own name (Decided 4;
 * the form says so when they tick the box).
 */
import { updateItem } from "@directus/sdk";
import type { ReadSpec } from "#core/server/utils/directus-graphql";
import { canCommentOnIdea, type IdeaViewer } from "#core/shared/ideas/access";
import type { IdeaRowIn } from "#core/shared/ideas/view";
import { MEETING_COMMENT_FIELDS } from "#core/server/utils/meeting-audience";
import { countOf, publicCommentsFilter } from "#core/server/utils/idea-reads";

export const IDEA_COMMENT_TARGET = "hoa_ideas";
export const IDEA_COMMENT_FIELDS = MEETING_COMMENT_FIELDS;

const idOf = (v: unknown): string | null =>
  !v ? null : typeof v === "string" ? v : typeof v === "object" && (v as any).id ? String((v as any).id) : null;

/** Every comment on one idea that is not deleted, oldest first. */
export function ideaCommentsSpec(orgId: string, ideaId: string): ReadSpec {
  return {
    collection: "hoa_comments",
    filter: {
      organization: { _eq: orgId },
      target_collection: { _eq: IDEA_COMMENT_TARGET },
      target_id: { _eq: ideaId },
      status: { _neq: "deleted" },
    },
    fields: [...IDEA_COMMENT_FIELDS],
    sort: ["date_created"],
    limit: 500,
  };
}

/** What a viewer reads of the thread: everything for whoever runs ideas; else no internal notes, and a hidden comment only its author's. */
export function ideaCommentsFor<T extends { is_internal?: boolean | null; is_hidden?: boolean | null; user_created?: unknown }>(
  rows: readonly T[],
  viewer: IdeaViewer,
  userId: string
): T[] {
  if (viewer.runs) return [...(rows ?? [])];
  return (rows ?? []).filter((c) => c.is_internal !== true && (c.is_hidden !== true || idOf(c.user_created) === userId));
}

/** May the viewer post on an idea they can see? */
export function mayCommentOnIdea(idea: IdeaRowIn, viewer: IdeaViewer): boolean {
  return viewer.runs || canCommentOnIdea(idea, viewer);
}

/** May the viewer post an internal note? Whoever runs ideas. */
export function mayPostIdeaNote(viewer: IdeaViewer): boolean {
  return viewer.runs;
}

/** Recount the idea's public comments into `comment_count`. Best-effort: the comment is already posted. */
export async function recountIdeaComments(orgId: string, ideaId: string): Promise<number | null> {
  try {
    const read = await readItemsBatch({
      n: { collection: "hoa_comments", count: "*", filter: publicCommentsFilter(orgId, ideaId) },
    });
    const n = countOf(read.n);
    await getTypedDirectus().request(updateItem("hoa_ideas" as any, ideaId, { comment_count: n } as any, { fields: ["id"] } as any));
    return n;
  } catch (e: any) {
    console.warn("[ideas] comment_count not kept:", e?.message ?? e);
    return null;
  }
}
