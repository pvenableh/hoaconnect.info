// GET /api/ops/ai-activity — AI turns across communities, newest first, with
// totals and the subject, community and person breakdowns. No text: opening a
// turn is /api/ops/ai-activity/:id. App Admin only (`ai.content`).
//
// Query: org, user, subject, surface, route, days (default 30) or from/to
// (YYYY-MM-DD), page, limit.
import { summarizeActivity } from "#core/shared/ai/activity";
import { requireOpsPermission } from "#core/server/utils/admin-auth";
import { parseActivityQuery, readActivityRows } from "#core/server/utils/ai-activity-reads";

export default defineEventHandler(async (event) => {
  await requireOpsPermission(event, "ai.content");
  const query = parseActivityQuery(getQuery(event));
  const { rows, truncated } = await readActivityRows(query);
  const limit = query.limit ?? 50;
  const page = query.page ?? 1;
  return {
    ...summarizeActivity(rows),
    rows: rows.slice((page - 1) * limit, page * limit),
    page,
    limit,
    total: rows.length,
    truncated,
  };
});
