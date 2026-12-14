/**
 * POST /api/org/past-books/helpers/:id/revoke — { orgId }: ends a helper's
 * access at once; their next read is refused. Logged under the person's name.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { revokeHelper } from "#core/server/utils/past-helpers";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = (await readBody(event).catch(() => null)) ?? {};
  return revokeHelper(event, await bankOrgId(event, body.orgId), id);
});
