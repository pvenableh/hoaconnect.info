/**
 * GET /api/ai/prompts?orgId=…&scope=… — suggested prompts for this person,
 * built from the community's rows (docs/plan-ai-access.md §3.5).
 *
 * Not AI gated: the same prompts serve the assistant and the no-model search.
 * Anyone with a seat may call it; what they see is narrowed by their role.
 */
// allow-ai-access: no model call, and the prompts are the fallback for people without the assistant.
import { promptsForEvent } from "#core/server/utils/prompt-reads";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  return { prompts: await promptsForEvent(event, orgId, { scope: String(q.scope || "").trim() || null }) };
});
