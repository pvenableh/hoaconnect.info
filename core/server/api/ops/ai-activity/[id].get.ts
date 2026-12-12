// GET /api/ops/ai-activity/:id — one turn's question, answer and citations,
// with the rest of its conversation listed. Records who opened it, and answers
// nothing if that cannot be written. App Admin only (`ai.content`).
import { requireOpsPermission } from "#core/server/utils/admin-auth";
import { readActivityTurn, recordViews } from "#core/server/utils/ai-activity-reads";

export default defineEventHandler(async (event) => {
  const actor = await requireOpsPermission(event, "ai.content");
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!/^[0-9a-z-]{1,64}$/i.test(id)) throw createError({ statusCode: 400, message: "id is required" });
  const turn = await readActivityTurn(id);
  if (!turn) throw createError({ statusCode: 404, message: "No such turn." });
  await recordViews(actor.userId, [turn]);
  return { turn };
});
