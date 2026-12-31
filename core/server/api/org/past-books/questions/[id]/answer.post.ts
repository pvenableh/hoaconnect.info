/**
 * POST /api/org/past-books/questions/:id/answer — { orgId, answer, seen, removeFile? }:
 * answer a question, change the answer, or (an asker) write down what the
 * person said. `seen` is the question's `version` as the screen showed it, and
 * `removeFile` takes the answer's file away with the save.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { answerQuestion } from "#core/server/utils/past-questions";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = (await readBody(event).catch(() => null)) ?? {};
  return answerQuestion(event, await bankOrgId(event, body.orgId), id, body);
});
