/** POST /api/org/past-books/files/:id/remove — `{ orgId, rowId }`: take it off one payment; off its last, the file is deleted. */
import { bankOrgId } from "#core/server/utils/bank";
import { takeOffRow } from "#core/server/utils/transaction-files";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event)) ?? {};
  return takeOffRow(event, await bankOrgId(event, body.orgId), String(getRouterParam(event, "id") ?? ""), body.rowId);
});
