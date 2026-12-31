/** PATCH /api/org/loans/:id (docs/plan-loan-tracking.md, LN.4). Who: core/server/utils/loans.ts. */
import { changeLoan } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => changeLoan(event, getRouterParam(event, "id"), (await readBody(event).catch(() => null)) ?? {}));
