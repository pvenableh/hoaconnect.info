/** POST /api/org/loans/:id/entries (docs/plan-loan-tracking.md, LN.4). Who: core/server/utils/loans.ts. */
import { addEntry } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => addEntry(event, getRouterParam(event, "id"), (await readBody(event).catch(() => null)) ?? {}));
