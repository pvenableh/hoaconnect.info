/**
 * DELETE /api/org/pages/:id?orgId=…|slug=… — delete a page
 * (docs/spec-pages.md, "Routes"). Its files (cover and block images) that no
 * other page of the community names are deleted and their bytes given back
 * to the storage counter. The records its live blocks named are untouched.
 *
 * Who: whoever edits pages (403 for anyone else, 404 for a page of another
 * community). One read request with the role context.
 */
import { deleteItem } from "@directus/sdk";
import { requireEditsPages } from "#core/server/utils/page-access";
import { pageParam, pagesOrgId, pagesSpec, readPagesAs, refusePage } from "#core/server/utils/page-reads";
import { pageFileIds, removePageFiles } from "#core/server/utils/page-files";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const id = pageParam(event);
  const orgId = await pagesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readPagesAs(event, orgId, { pages: pagesSpec(orgId) });
  requireEditsPages(viewer, "Deleting a page");
  const pages = rows.pages ?? [];
  const row = pages.find((p) => String(p.id) === id);
  if (!row) refusePage(404, "not_found");

  await getTypedDirectus().request(deleteItem("hoa_pages" as any, id));

  const elsewhere = new Set(pages.filter((p) => String(p.id) !== id).flatMap((p) => pageFileIds(p)));
  const files = pageFileIds(row).filter((f) => !elsewhere.has(f));
  if (files.length) await removePageFiles(orgId, files);
  return { id };
});
