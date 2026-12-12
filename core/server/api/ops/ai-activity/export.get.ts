// GET /api/ops/ai-activity/export — the filtered turns as CSV, newest first,
// text included. Every row with text counts as opened and is recorded. App
// Admin only (`ai.content`). Takes the list's filters.
import { activityCsv } from "#core/shared/ai/activity";
import { requireOpsPermission } from "#core/server/utils/admin-auth";
import { EXPORT_LIMIT, parseActivityQuery, readActivityText, recordViews } from "#core/server/utils/ai-activity-reads";

export default defineEventHandler(async (event) => {
  const actor = await requireOpsPermission(event, "ai.content");
  const turns = await readActivityText(parseActivityQuery(getQuery(event)), [], EXPORT_LIMIT);
  await recordViews(actor.userId, turns);
  setResponseHeader(event, "content-type", "text/csv; charset=utf-8");
  setResponseHeader(event, "content-disposition", `attachment; filename="ai-activity-${new Date().toISOString().slice(0, 10)}.csv"`);
  return activityCsv(turns);
});
