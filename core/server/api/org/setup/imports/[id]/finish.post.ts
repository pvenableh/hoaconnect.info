/**
 * POST /api/org/setup/imports/:id/finish `{ orgId }` — run an import that
 * stopped part way to its end: the same job, skipping what is there. Admins.
 */
import { importAnswer, readImportRecord, requireImporter, runImport, stillWriting } from "#core/server/utils/home-import";

export default defineEventHandler(async (event) => {
  const orgId = String((await readBody(event))?.orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const userId = await requireImporter(event, orgId, { write: true });
  const record = await readImportRecord(orgId, String(getRouterParam(event, "id")));
  if (record.status !== "imported") throw createError({ statusCode: 409, message: "That import was undone." });
  if (record.counts?.state === "done") return importAnswer(record);
  if (stillWriting(record)) throw createError({ statusCode: 409, message: "That import is still running. Give it a minute." });
  return runImport(orgId, userId, record);
});
