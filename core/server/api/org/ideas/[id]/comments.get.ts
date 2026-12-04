/**
 * GET /api/org/ideas/:id/comments?orgId=…|slug=… — the thread on one idea
 * (docs/spec-ideas.md, "Routes"), as on a decision. An idea the caller may
 * not see (another community's, or a hidden one for anyone but its author and
 * whoever runs ideas) is a 404. The role context, the idea and its comments
 * are ONE request; who sees which comment is `ideaCommentsFor`.
 */
import { ideaCommentsFor, ideaCommentsSpec } from "#core/server/utils/idea-comments";
import { ideaParam, ideasOrgId, loadIdeaAs } from "#core/server/utils/idea-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, userId, rows } = await loadIdeaAs(event, orgId, ideaId, { comments: ideaCommentsSpec(orgId, ideaId) });
  return { comments: ideaCommentsFor(rows.comments ?? [], viewer, userId) };
});
