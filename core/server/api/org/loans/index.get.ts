/** GET /api/org/loans?orgId (docs/plan-loan-tracking.md, LN.4). Who: core/server/utils/loans.ts. */
import { listLoans } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => listLoans(event, getQuery(event).orgId));
