/**
 * Supporting an idea (docs/spec-ideas.md, "Who sees what" › Supports;
 * Decided 3). A support is by member, once per idea: its row id is a UUIDv5
 * of (idea, member) (idea-ids.ts), so a double click, or two tabs, cannot
 * support twice. `support_count` on the idea is recounted from the rows after
 * every change, so two supports at once both land in it.
 */
import { updateItem } from "@directus/sdk";
import { SUPPORT_REFUSAL_TEXT, type SupportRefusal } from "#core/shared/ideas/access";
import { countOf, supportCountSpec } from "./idea-reads";

/** The HTTP answer for a support refusal. */
export function supportRefused(reason: SupportRefusal) {
  const status = reason === "inactive" || reason === "own_idea" ? 403 : reason === "not_visible" ? 404 : 409;
  return createError({ statusCode: status, statusMessage: SUPPORT_REFUSAL_TEXT[reason], data: { reason } });
}

export const isDuplicateRow = (e: any) =>
  (Array.isArray(e?.errors) && e.errors.some((x: any) => x?.extensions?.code === "RECORD_NOT_UNIQUE")) || e?.code === "RECORD_NOT_UNIQUE";

/** Recount the idea's supports into `support_count`; returns the count. */
export async function recountIdeaSupport(orgId: string, ideaId: string): Promise<number> {
  const read = await readItemsBatch({ n: supportCountSpec(orgId, ideaId) });
  const n = countOf(read.n);
  await getTypedDirectus().request(updateItem("hoa_ideas" as any, ideaId, { support_count: n } as any, { fields: ["id"] } as any));
  return n;
}
