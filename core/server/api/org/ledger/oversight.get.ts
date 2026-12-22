/**
 * GET /api/org/ledger/oversight?orgId= — who can see and check the books (docs/spec-month-close.md §7; package Y.3).
 * For an admin or a board member: the list with each person's and group's grants. Behind FUND_LEDGER=1.
 */
import { loadOversight } from "#core/server/utils/oversight";
import { requireOversightEditor } from "#core/server/utils/oversight-access";

export default defineEventHandler(async (event) => {
  const { ctx } = await requireOversightEditor(event, String(getQuery(event).orgId ?? ""));
  return loadOversight(getTypedDirectus(), ctx);
});
