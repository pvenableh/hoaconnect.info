/**
 * PATCH /api/org/ideas/categories/:id — { orgId|slug, label?, archived? }:
 * rename, archive or unarchive one of the community's categories
 * (docs/spec-ideas.md, "Routes"; Decided 7). A rename follows the label rules
 * (it may keep its own label, with another case); unarchiving is refused when
 * 20 are already active. Archiving keeps the category on the ideas filed
 * under it and stops offering it for new ones. Another community's category
 * is a 404. Who: whoever runs ideas.
 */
import { updateItem } from "@directus/sdk";
import { CATEGORY_REFUSAL_TEXT, checkCategoryLabel, decideCategoryUnarchive } from "#core/shared/ideas/categories";
import { IDEA_CATEGORY_FIELDS, ideaCategoriesSpec, ideaParam, ideasOrgId, readIdeasAs, requireRunsIdeas } from "#core/server/utils/idea-reads";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const id = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readIdeasAs(event, orgId, { cats: ideaCategoriesSpec(orgId) });
  requireRunsIdeas(viewer, "Editing the categories");

  const existing = rows.cats ?? [];
  const row = existing.find((c) => String(c.id) === id);
  if (!row) throw createError({ statusCode: 404, statusMessage: CATEGORY_REFUSAL_TEXT.not_found });

  const patch: Record<string, unknown> = {};
  if (raw?.label !== undefined) {
    const check = checkCategoryLabel(raw.label, existing, id);
    if (check.ok === false) throw createError({ statusCode: check.reason === "duplicate" ? 409 : 400, statusMessage: CATEGORY_REFUSAL_TEXT[check.reason], data: { reason: check.reason } });
    if (check.label !== row.label) patch.label = check.label;
  }
  if (raw?.archived !== undefined) {
    if (typeof raw.archived !== "boolean") throw createError({ statusCode: 400, statusMessage: "archived is true or false." });
    if (raw.archived === false) {
      const ok = decideCategoryUnarchive(id, existing);
      if (ok.ok === false) throw createError({ statusCode: 409, statusMessage: CATEGORY_REFUSAL_TEXT[ok.reason], data: { reason: ok.reason } });
    }
    if (raw.archived !== (row.archived === true)) patch.archived = raw.archived;
  }

  const next = { ...row, ...patch };
  if (Object.keys(patch).length) {
    await getTypedDirectus().request(updateItem("hoa_idea_categories" as any, id, patch as any, { fields: [...IDEA_CATEGORY_FIELDS] } as any));
  }
  return { category: { id, label: String(next.label ?? ""), sort: Number(next.sort) || 0, archived: next.archived === true } };
});
