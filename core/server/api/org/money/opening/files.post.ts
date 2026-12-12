/**
 * POST /api/org/money/opening/files — multipart `orgId`, `file` (package
 * 4.11, docs/spec-payments-desk.md §21.2). A bank statement or the
 * accountant's document: a PDF or a photo, 4 MB at most, filed in Records ›
 * Opening balances and marked `record-opening`, as the sender's. Answers
 * `{ fileId }`; the draft or the adjustment names it. Admin or the Treasurer.
 */
import { readOpening, requireOpeningWrite, storeOpeningFile } from "#core/server/utils/opening";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const orgId = parts.find((p) => p.name === "orgId")?.data.toString("utf8").trim() ?? "";
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const ctx = await readOpening(orgId);
  const who = await requireOpeningWrite(event, ctx);
  const part = parts.find((p) => p.name === "file" && p.filename);
  const stored = await storeOpeningFile(orgId, who.userId, part);
  await addOrgStorageUsage(orgId, part?.data.length ?? 0);
  return { fileId: stored.id, filename: stored.filename, type: stored.type };
});
