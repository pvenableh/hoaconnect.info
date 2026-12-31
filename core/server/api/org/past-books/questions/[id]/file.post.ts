/**
 * POST /api/org/past-books/questions/:id/file — multipart `orgId`, `which`
 * ("question" or "answer"), `seen` and `file`: attach one photo or PDF, or put
 * it in place of the one there.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { attachQuestionFile } from "#core/server/utils/past-question-files";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const parts = (await readMultipartFormData(event)) ?? [];
  const field = (name: string) => parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim();
  return attachQuestionFile(event, await bankOrgId(event, field("orgId")), id, {
    which: field("which"),
    seen: field("seen"),
    part: parts.find((p) => p.name === "file"),
  });
});
