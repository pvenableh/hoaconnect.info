/** GET /api/org/setup/imports/:id/file?orgId= — the file an import was made from. Admins. */
import { streamDirectusFile } from "#core/server/utils/asset-stream";
import { readImportRecord, requireImporter } from "#core/server/utils/home-import";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireImporter(event, orgId);
  const record = await readImportRecord(orgId, String(getRouterParam(event, "id")));
  if (!record.file) throw createError({ statusCode: 404, message: "Not found" });
  return streamDirectusFile(event, { id: String(record.file), filename_download: record.file_name }, { transforms: false });
});
