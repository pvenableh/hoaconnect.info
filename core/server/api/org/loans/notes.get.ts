/** GET /api/org/loans/notes?orgId&from&to (docs/plan-loan-tracking.md §7, D9). Who: core/server/utils/loans.ts. */
import { loanNotes } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  return loanNotes(event, q.orgId, q.from, q.to);
});
