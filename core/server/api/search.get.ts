import type { SearchGroupResult } from "#core/shared/search";
import type { Answer } from "#core/shared/search/intents";
import type { Passage } from "#core/shared/search/passages";
import { runGuidedSearch } from "#core/server/utils/guided-search";

interface SearchResponse {
  answers: Answer[];
  passages: Passage[];
  groups: SearchGroupResult[];
}

/**
 * GET /api/search?orgId=…|slug=…&q=… — guided search: quick answers, cited
 * passages and records. No model or embedding call, no credits. Everyone with a
 * seat may call it; the staff groups stay staff's.
 *
 * The work is runGuidedSearch (core/server/utils/guided-search.ts), shared with
 * the AI routes: one request to Directus, every row narrowed by its owning
 * module's rule before it is returned. Passage scores stay on the server.
 */
export default defineEventHandler(async (event): Promise<SearchResponse> => {
  const session = await requireUserSession(event);
  const userId = String((session.user as { id?: string } | undefined)?.id ?? "");
  const query = getQuery(event);
  const orgId = String(query.orgId || "") || (query.slug ? await resolveOrgId({ slug: String(query.slug) }) : "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const found = await runGuidedSearch(event, orgId, userId, query.q);
  return {
    answers: found.answers,
    passages: found.passages.map(({ score: _s, collection: _c, updated: _u, ...p }) => p),
    groups: found.groups,
  };
});
