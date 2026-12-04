/**
 * DELETE /api/org/ideas/categories/:id?orgId=…|slug=… — delete a category no
 * idea uses (docs/spec-ideas.md, "Routes"; Decided 7). One in use, by any
 * idea of the community, hidden ones included, is refused with 409 `in_use`:
 * archive it instead, so its ideas keep it. Another community's category is a
 * 404. Who: whoever runs ideas. The count rides with the role context: one
 * request.
 */
import { deleteItem } from "@directus/sdk";
import { CATEGORY_REFUSAL_TEXT, decideCategoryDelete } from "#core/shared/ideas/categories";
import { countOf, ideaCategoriesSpec, ideaParam, ideasOrgId, readIdeasAs, requireRunsIdeas } from "#core/server/utils/idea-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const id = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readIdeasAs(event, orgId, {
    cats: ideaCategoriesSpec(orgId),
    using: { collection: "hoa_ideas", count: "*", filter: { organization: { _eq: orgId }, category: { _eq: id } } },
  });
  requireRunsIdeas(viewer, "Editing the categories");
  if (!(rows.cats ?? []).some((c) => String(c.id) === id)) throw createError({ statusCode: 404, statusMessage: CATEGORY_REFUSAL_TEXT.not_found });

  const decision = decideCategoryDelete(countOf(rows.using));
  if (!decision.ok) throw createError({ statusCode: 409, statusMessage: CATEGORY_REFUSAL_TEXT.in_use, data: { reason: "in_use" } });
  await getTypedDirectus().request(deleteItem("hoa_idea_categories" as any, id));
  return { deleted: id };
});
