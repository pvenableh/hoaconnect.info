/**
 * POST /api/org/bank/transactions/:id/record-loan (docs/plan-loan-tracking.md §4.5).
 * Body `{ orgId, loan, interest?, fee?, early? }`; the amount and day are the row's.
 * Who: an admin or the Treasurer who may match bank rows (core/server/utils/loans.ts).
 */
import { recordRowForLoan } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => recordRowForLoan(event, String(getRouterParam(event, "id") ?? ""), (await readBody(event).catch(() => null)) ?? {}));
