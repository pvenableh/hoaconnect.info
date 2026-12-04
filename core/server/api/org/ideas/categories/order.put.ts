/**
 * PUT /api/org/ideas/categories/order — { orgId|slug, ids }: the community's
 * categories, every one (archived included), in their new order
 * (docs/spec-ideas.md, "Categories": drag to reorder). Refused unless it
 * names exactly the community's categories, once each. Only the rows whose
 * place changed are written, in one request. Who: whoever runs ideas.
 */
import * as sdk from "@directus/sdk";
import { ideaCategoriesSpec, ideasOrgId, readIdeasAs, requireRunsIdeas } from "#core/server/utils/idea-reads";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readIdeasAs(event, orgId, { cats: ideaCategoriesSpec(orgId) });
  requireRunsIdeas(viewer, "Editing the categories");

  const existing = rows.cats ?? [];
  const ids: unknown = raw?.ids;
  const known = new Set(existing.map((c) => String(c.id)));
  const valid =
    Array.isArray(ids) &&
    ids.length === known.size &&
    new Set(ids).size === ids.length &&
    ids.every((id) => typeof id === "string" && known.has(id));
  if (!valid) throw createError({ statusCode: 400, statusMessage: "The order has to name every category of this community, once each." });

  const current = new Map(existing.map((c) => [String(c.id), Number(c.sort)]));
  const moved = (ids as string[]).map((id, i) => ({ id, sort: i + 1 })).filter((c) => current.get(c.id) !== c.sort);
  if (moved.length) await getTypedDirectus().request((sdk as any).updateItemsBatch("hoa_idea_categories", moved));
  return { ids };
});
