// DELETE /api/ai/lessons/:id?orgId= — Forget one of the signed-in person's own
// lessons. The id stays on their profile, so it is left out of every later
// turn and rebuild. No model is called.

import { forgetLesson } from "#core/server/utils/ai-lessons";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const userId = (session.user as any)?.id ?? null;
  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const orgId = String(getQuery(event).orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "assistant", orgId);
  if (!userId) throw createError({ statusCode: 401, message: "Sign in first" });

  const forgotten = await forgetLesson(userId, orgId, decodeURIComponent(id));
  if (!forgotten) throw createError({ statusCode: 404, message: "Lesson not found" });
  return { id, forgotten: true };
});
