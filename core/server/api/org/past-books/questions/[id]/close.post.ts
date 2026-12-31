/**
 * POST /api/org/past-books/questions/:id/close — { orgId, note?, seen }: close
 * a question. The note is required when there is no answer. A closed question
 * never reopens.
 *
 * Who: admins, the President, the Treasurer and the Secretary.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { closeQuestion } from "#core/server/utils/past-questions";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = (await readBody(event).catch(() => null)) ?? {};
  return closeQuestion(event, await bankOrgId(event, body.orgId), id, body);
});
