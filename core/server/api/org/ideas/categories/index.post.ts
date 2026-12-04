/**
 * POST /api/org/ideas/categories — { orgId|slug, label }: add a category at
 * the end of the community's list (docs/spec-ideas.md, "Routes"; Decided 7).
 * The label is trimmed, 1–60 characters, unique in the community with case
 * ignored (archived ones included), and at most 20 may be active
 * (core/shared/ideas/categories.ts). A community with none is seeded first,
 * so adding before anyone read the list does not lose the defaults.
 * Who: whoever runs ideas.
 */
import { createItem } from "@directus/sdk";
import { CATEGORY_REFUSAL_TEXT, decideCategoryAdd } from "#core/shared/ideas/categories";
import { IDEA_CATEGORY_FIELDS, ideaCategoriesSpec, ideasOrgId, readIdeasAs, requireRunsIdeas } from "#core/server/utils/idea-reads";
import { ensureIdeaCategories } from "#core/server/utils/idea-category-seed";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readIdeasAs(event, orgId, { cats: ideaCategoriesSpec(orgId) });
  requireRunsIdeas(viewer, "Editing the categories");

  const existing = await ensureIdeaCategories(orgId, rows.cats);
  const check = decideCategoryAdd(raw?.label, existing);
  if (check.ok === false) {
    throw createError({ statusCode: check.reason === "duplicate" || check.reason === "too_many" ? 409 : 400, statusMessage: CATEGORY_REFUSAL_TEXT[check.reason], data: { reason: check.reason } });
  }
  const sort = existing.reduce((m, c) => Math.max(m, Number(c.sort) || 0), 0) + 1;
  const created: any = await getTypedDirectus().request(
    createItem("hoa_idea_categories" as any, { organization: orgId, label: check.label, sort, archived: false } as any, { fields: [...IDEA_CATEGORY_FIELDS] } as any)
  );
  return { category: { id: String(created.id), label: check.label, sort, archived: false } };
});
