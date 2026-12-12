// GET /api/ops/ai-activity/unanswered — the questions the records could not
// answer, with their text: the list that drives new intents and synonyms
// (docs/plan-ai-access.md §3.4). Each question shown counts as opened and is
// recorded. App Admin only (`ai.content`). Takes the list's filters.
import { requireOpsPermission } from "#core/server/utils/admin-auth";
import { parseActivityQuery, readActivityText, recordViews, unansweredFilter } from "#core/server/utils/ai-activity-reads";

const LIMIT = 100;

export default defineEventHandler(async (event) => {
  const actor = await requireOpsPermission(event, "ai.content");
  const turns = (await readActivityText(parseActivityQuery(getQuery(event)), [unansweredFilter], LIMIT)).filter((t) => t.question);
  await recordViews(actor.userId, turns);
  return { turns, limit: LIMIT };
});
