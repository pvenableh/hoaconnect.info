/** POST /api/org/past-books/files/:id/rows — `{ orgId, rowId }`: put the document on another payment too. */
import { bankOrgId } from "#core/server/utils/bank";
import { addToRow } from "#core/server/utils/transaction-files";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event)) ?? {};
  return addToRow(event, await bankOrgId(event, body.orgId), String(getRouterParam(event, "id") ?? ""), body.rowId);
});
