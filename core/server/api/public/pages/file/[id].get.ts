/**
 * GET /api/public/pages/file/:id — an image of a PUBLIC page, for anyone, no
 * session (docs/spec-pages.md, "Page images").
 *
 * Serves only a `record-page` file that a published public page names (its
 * cover, or an image in one of its content blocks), in a community whose
 * `pages` module is on (`isPublicPageFile`, page-files.ts). Every other file,
 * a members' page's image included, is the same 404: this route never says
 * whether a file exists. Image transforms are allowed, as on the asset proxy,
 * so the page can ask for a size.
 */
import { readFile } from "@directus/sdk";
import { RECORD_FILE_MARKS } from "#core/shared/records/files";
import { isPublicPageFile } from "#core/server/utils/page-files";
import { streamDirectusFile } from "#core/server/utils/asset-stream";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "");
  const notFound = () => createError({ statusCode: 404, statusMessage: "File not found" });
  if (!UUID.test(id)) throw notFound();

  let file: { id: string; type?: string | null; filename_download?: string | null; description?: string | null };
  try {
    file = (await getTypedDirectus().request(readFile(id, { fields: ["id", "type", "filename_download", "description"] }))) as typeof file;
  } catch {
    throw notFound();
  }
  if (file?.description !== RECORD_FILE_MARKS.page || !(file.type ?? "").startsWith("image/")) throw notFound();
  if (!(await isPublicPageFile(id))) throw notFound();
  return streamDirectusFile(event, file);
});
