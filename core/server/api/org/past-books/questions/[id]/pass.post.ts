/**
 * POST /api/org/past-books/questions/:id/pass — { orgId, askedMemberId, seen }:
 * ask someone else an open question. The person it was for stops seeing it.
 *
 * Who: admins, the President, the Treasurer and the Secretary.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { passQuestion } from "#core/server/utils/past-questions";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = (await readBody(event).catch(() => null)) ?? {};
  return passQuestion(event, await bankOrgId(event, body.orgId), id, body);
});
