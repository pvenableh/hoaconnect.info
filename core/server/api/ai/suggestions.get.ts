/**
 * GET /api/ai/suggestions?orgId=… — the texts of the caller's suggested
 * prompts, for the assistant. The prompts themselves come from
 * GET /api/ai/prompts (core/server/utils/prompt-reads.ts); this adds the
 * assistant's gate.
 */
import { promptsForEvent } from "#core/server/utils/prompt-reads";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "assistant", orgId);
  return { suggestions: (await promptsForEvent(event, orgId)).map((p) => p.text) };
});
