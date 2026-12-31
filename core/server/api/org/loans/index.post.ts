/** POST /api/org/loans (docs/plan-loan-tracking.md, LN.4). Who: core/server/utils/loans.ts. */
import { addLoan } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => addLoan(event, (await readBody(event).catch(() => null)) ?? {}));
