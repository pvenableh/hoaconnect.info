/** GET /api/org/past-books/files/:id/file?orgId — the document, for whoever reads Past Years. */
import { bankOrgId } from "#core/server/utils/bank";
import { streamForBoard } from "#core/server/utils/transaction-files";

export default defineEventHandler(async (event) => streamForBoard(event, await bankOrgId(event, getQuery(event).orgId), String(getRouterParam(event, "id") ?? "")));
