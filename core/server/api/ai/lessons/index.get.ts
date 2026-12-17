// GET /api/ai/lessons?orgId= — the signed-in person's own lessons in this
// community ("Lessons from your decisions"): the stored list, forgotten ones
// already taken out. Nobody sees another person's. No model is called.

import { readLessons } from "#core/server/utils/ai-lessons";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const userId = (session.user as any)?.id ?? null;
  const orgId = String(getQuery(event).orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "assistant", orgId);

  const lessons = await readLessons(userId, orgId);
  return { lessons: lessons.map((l) => ({ id: l.id, text: l.text })) };
});
