/**
 * GET /api/org/past-books/questions/:id/file?orgId&which=question|answer — the
 * file, for whoever may read the question. The only way it is opened.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { streamQuestionFile } from "#core/server/utils/past-question-files";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const query = getQuery(event);
  return streamQuestionFile(event, await bankOrgId(event, query.orgId), id, query.which);
});
