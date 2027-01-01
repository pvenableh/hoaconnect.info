/** PATCH /api/org/past-books/files/:id — `{ orgId, kind?, ownersSee? }`. */
import { bankOrgId } from "#core/server/utils/bank";
import { changeFile } from "#core/server/utils/transaction-files";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event)) ?? {};
  return changeFile(event, await bankOrgId(event, body.orgId), String(getRouterParam(event, "id") ?? ""), { kind: body.kind, ownersSee: body.ownersSee });
});
