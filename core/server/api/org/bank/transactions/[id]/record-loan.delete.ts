/** DELETE /api/org/bank/transactions/:id/record-loan?orgId: undo Record for a Loan (docs/plan-loan-tracking.md §4.5). */
import { unrecordRowForLoan } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => unrecordRowForLoan(event, String(getRouterParam(event, "id") ?? ""), getQuery(event).orgId));
