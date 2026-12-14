/**
 * POST /api/org/past-books/helpers/:id/renew — { orgId, days? }: a new end
 * date, `days` (60 unless set) from today. Logged under the granter's name.
 * A grant taken back is granted again instead.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { renewHelper } from "#core/server/utils/past-helpers";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = (await readBody(event).catch(() => null)) ?? {};
  return renewHelper(event, await bankOrgId(event, body.orgId), id, body);
});
