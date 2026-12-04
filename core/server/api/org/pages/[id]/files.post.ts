/**
 * POST /api/org/pages/:id/files — multipart: `orgId` (or `slug`), `file`,
 * and `use` = `cover` or `block` (docs/spec-pages.md, "Page images").
 *
 * JPEG, PNG or WebP, at most 10 MB as sent, capped and re-encoded
 * (image-optimize.ts), stored as a page record file (Records › Pages,
 * `record-page`) under a neutral name and counted toward the community's
 * storage.
 *
 *   cover  the file becomes the page's cover at once; the previous cover,
 *          when no other page names it, is deleted and its bytes given back.
 *   block  the file is returned for a content block; the page names it when
 *          the editor saves the body (PATCH). Until then it is served to no
 *          one (page-files.ts).
 *
 * Who: whoever edits pages (403 for anyone else, 404 for a page of another
 * community). One read request with the role context, then the upload.
 */
import { updateItem } from "@directus/sdk";
import { refId } from "#core/shared/pages/records";
import { requireEditsPages } from "#core/server/utils/page-access";
import { PAGE_FIELDS, pageEditItemOut, pageParam, pagesOrgId, pagesSpec, readPagesAs, refusePage } from "#core/server/utils/page-reads";
import { pageFileIds, removePageFiles, storePageImage } from "#core/server/utils/page-files";

export default defineEventHandler(async (event) => {
  const parts = (await readMultipartFormData(event)) ?? [];
  const field = (name: string) => parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim() ?? "";
  const id = pageParam(event);
  const orgId = await pagesOrgId({ orgId: field("orgId") || undefined, slug: field("slug") || undefined });
  const use = field("use") || "block";
  if (use !== "cover" && use !== "block") {
    throw createError({ statusCode: 400, statusMessage: "An image is for the cover or a block.", data: { reason: "bad_use" } });
  }
  const { viewer, rows, userId } = await readPagesAs(event, orgId, { pages: pagesSpec(orgId) });
  requireEditsPages(viewer, "Uploading a page image");
  const pages = rows.pages ?? [];
  const row = pages.find((p) => String(p.id) === id);
  if (!row) refusePage(404, "not_found");

  const stored = await storePageImage(orgId, userId, parts.find((p) => p.name === "file" && p.filename));
  const file = { id: stored.id, type: stored.type, width: stored.width, height: stored.height };
  if (use === "block") return { file };

  let updated: any;
  try {
    updated = await getTypedDirectus().request(updateItem("hoa_pages" as any, id, { cover: stored.id } as any, { fields: [...PAGE_FIELDS] } as any));
  } catch (e) {
    // Nothing names the new file, so nothing would ever show or remove it.
    await removePageFiles(orgId, [stored.id]);
    throw e;
  }
  const old = refId(row.cover);
  const elsewhere = new Set(pages.filter((p) => String(p.id) !== id).flatMap((p) => pageFileIds(p)));
  const stillNamed = new Set(pageFileIds({ blocks: row.blocks }));
  if (old && old !== stored.id && !elsewhere.has(old) && !stillNamed.has(old)) await removePageFiles(orgId, [old]);
  const page = updated && typeof updated === "object" ? { ...row, ...updated } : { ...row, cover: stored.id };
  return { file, page: pageEditItemOut(page) };
});
