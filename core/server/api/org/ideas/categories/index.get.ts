/**
 * GET /api/org/ideas/categories?orgId=…|slug=… — the community's idea
 * categories (docs/spec-ideas.md, "Routes"; Decided 7), every one, archived
 * included (old ideas still show theirs), in sort order. The first read that
 * finds none seeds the defaults (idea-category-seed.ts), safely under two
 * first reads at once. `offered` is what a new idea may take: the active ones.
 * Who: anyone who sees the community's ideas; `canEdit` for whoever runs them.
 */
import { offeredCategories } from "#core/shared/ideas/categories";
import { ideaCategoriesSpec, ideasOrgId, readIdeasAs } from "#core/server/utils/idea-reads";
import { ensureIdeaCategories } from "#core/server/utils/idea-category-seed";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await ideasOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readIdeasAs(event, orgId, { cats: ideaCategoriesSpec(orgId) });
  const categories = (await ensureIdeaCategories(orgId, rows.cats)).map(categoryOut);
  return {
    categories,
    offered: offeredCategories(categories).map((c) => c.id),
    canEdit: viewer.runs,
  };
});

function categoryOut(c: any) {
  return { id: String(c.id), label: String(c.label ?? ""), sort: Number(c.sort) || 0, archived: c.archived === true };
}
