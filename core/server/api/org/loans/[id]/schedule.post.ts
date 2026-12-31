/** POST /api/org/loans/:id/schedule `{ orgId, csv }` (docs/plan-loan-tracking.md §4.3). Who: core/server/utils/loans.ts. */
import { addSchedule } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => addSchedule(event, getRouterParam(event, "id"), (await readBody(event).catch(() => null)) ?? {}));
