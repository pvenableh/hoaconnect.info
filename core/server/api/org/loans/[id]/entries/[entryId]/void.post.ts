/** POST /api/org/loans/:id/entries/:entryId/void (docs/plan-loan-tracking.md, LN.4). Who: core/server/utils/loans.ts. */
import { voidEntry } from "#core/server/utils/loans";

export default defineEventHandler(async (event) => voidEntry(event, getRouterParam(event, "id"), getRouterParam(event, "entryId"), (await readBody(event).catch(() => null)) ?? {}));
