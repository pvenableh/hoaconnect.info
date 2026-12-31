/** DELETE /api/org/loans/:id?orgId (docs/plan-loan-tracking.md, LN.4). Who: core/server/utils/loans.ts. */
import { removeLoan } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => removeLoan(event, getQuery(event).orgId, getRouterParam(event, "id")));
