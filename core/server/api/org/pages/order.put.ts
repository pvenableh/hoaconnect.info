/**
 * PUT /api/org/pages/order — { orgId|slug, ids }: every page of the community,
 * drafts included, in its new order (docs/spec-pages.md, "Routes"). Refused
 * unless it names exactly the community's pages, once each. Only the rows
 * whose place changed are written, in one request.
 *
 * Who: whoever edits pages. One read request with the role context.
 */
import * as sdk from "@directus/sdk";
import { requireEditsPages } from "#core/server/utils/page-access";
import { pagesOrgId, pagesSpec, readPagesAs, refusePage } from "#core/server/utils/page-reads";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await pagesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readPagesAs(event, orgId, { pages: pagesSpec(orgId) });
  requireEditsPages(viewer, "Ordering the pages");

  const existing = rows.pages ?? [];
  const ids: unknown = raw?.ids;
  const known = new Set(existing.map((p) => String(p.id)));
  const valid =
    Array.isArray(ids) &&
    ids.length === known.size &&
    new Set(ids).size === ids.length &&
    ids.every((id) => typeof id === "string" && known.has(id));
  if (!valid) refusePage(400, "bad_order");

  const current = new Map(existing.map((p) => [String(p.id), Number(p.sort)]));
  const moved = (ids as string[]).map((id, i) => ({ id, sort: i + 1 })).filter((p) => current.get(p.id) !== p.sort);
  if (moved.length) await getTypedDirectus().request((sdk as any).updateItemsBatch("hoa_pages", moved));
  return { ids };
});
