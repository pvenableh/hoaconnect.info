/** POST /api/org/loans/:id/terms (docs/plan-loan-tracking.md, LN.4). Who: core/server/utils/loans.ts. */
import { addTerms } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => addTerms(event, getRouterParam(event, "id"), (await readBody(event).catch(() => null)) ?? {}));
