/**
 * POST /api/org/past-books/questions — { orgId, question, askedMemberId,
 * rowIds?, year?, accountId?, statementId?, follows? }: ask a person a question
 * about past finances. It changes no figure. A follow-up with no `rowIds` is
 * about the same rows as the question it follows.
 *
 * Who: admins, the President, the Treasurer and the Secretary.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { askQuestion } from "#core/server/utils/past-questions";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  return askQuestion(event, await bankOrgId(event, body.orgId), body);
});
