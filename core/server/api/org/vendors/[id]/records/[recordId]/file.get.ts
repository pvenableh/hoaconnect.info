/** GET /api/org/vendors/:id/records/:recordId/file?orgId — the document, for admins and board seats. */
import { bankOrgId } from "#core/server/utils/bank";
import { streamRecordFile } from "#core/server/utils/vendor-history";

export default defineEventHandler(async (event) => streamRecordFile(event, await bankOrgId(event, getQuery(event).orgId), String(getRouterParam(event, "id") ?? ""), String(getRouterParam(event, "recordId") ?? "")));
