/**
 * POST /api/org/threads/follow — { orgId, target_collection, target_id, muted }:
 * mute or unmute my row. A muted row never turns unread, and muting clears
 * what is unread now.
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { setMyThreadRow } from "#core/server/utils/thread-follows";

export default defineEventHandler(async (event) => {
  const { userId } = await requireAuthenticatedUser(event);
  const body = await readBody(event).catch(() => null);
  const orgId = requireOrgId(body?.orgId);
  const collection = String(body?.target_collection ?? "").trim();
  const targetId = String(body?.target_id ?? "").trim();
  if (!collection || !targetId) throw createError({ statusCode: 400, message: "target_collection and target_id are required" });
  if (typeof body?.muted !== "boolean") throw createError({ statusCode: 400, message: "muted must be true or false" });
  const row = await setMyThreadRow({ orgId, userId, collection, targetId, patch: body.muted ? { muted: true, unread: false, mentioned: false } : { muted: false } });
  if (!row) throw createError({ statusCode: 404, message: "You are not in this thread." });
  return { ok: true, muted: body.muted };
});
