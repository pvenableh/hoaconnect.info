/** DELETE /api/org/loans/:id/files/:fileId?orgId (docs/plan-loan-tracking.md, LN.4). Who: core/server/utils/loans.ts. */
import { removeLoanFile } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => removeLoanFile(event, getQuery(event).orgId, getRouterParam(event, "id"), getRouterParam(event, "fileId")));
