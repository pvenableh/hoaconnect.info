/**
 * POST /api/org/projects/read-paper (multipart: `orgId`, `file`) — have the
 * assistant read a contract or proposal (docs/plan-contract-to-project.md §6.2).
 * Answers `facts` (PaperFacts) and `credits`. The file is not stored.
 *
 * Who: whoever may use the paper wizard (requirePaperWizard), then the assistant (`requireAiAccess`: the feature
 * switch, the community's audience, the person's own setting and their monthly
 * cap), then the community's AI credits. The file's type and size limits are the
 * vendor record upload's.
 */
import { readUploadedPaper } from "#core/server/utils/paper-read";
import { uploadKindOf } from "#core/server/utils/private-uploads";

/** As `saveRecord` allows (vendor-history.ts). */
const MAX_BYTES = 4 * 1024 * 1024;

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const orgId = parts.find((p) => p.name === "orgId" && !p.filename)?.data.toString("utf8").trim();
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId is required" });

  const { userId } = await requirePaperWizard(event, orgId);

  const file = parts.find((p) => p.name === "file" && p.filename);
  if (!file?.data?.length) throw createError({ statusCode: 400, message: "Choose the file." });
  if (file.data.length > MAX_BYTES) throw createError({ statusCode: 413, message: "That file is over 4 MB. Save a smaller copy and try again." });
  const kind = uploadKindOf(file.data);
  if (!kind) throw createError({ statusCode: 400, message: "Attach a PDF or a photo (JPEG, PNG or WebP)." });

  await requireAiAccess(event, "assistant", orgId, { spends: true });

  // allow-ai-activity: readUploadedPaper records its own activity row (one per read).
  return readUploadedPaper(event, { orgId, userId, bytes: file.data, kind });
});
