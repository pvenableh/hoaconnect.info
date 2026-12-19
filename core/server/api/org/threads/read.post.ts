/**
 * POST /api/org/threads/read — { orgId, target_collection, target_id }: my row
 * in that record's thread goes read (`unread: false`, `mentioned: false`, `last_read_at` now).
 * Called when a comment thread mounts and when a live comment arrives while it
 * is open. Quiet when there is no row: someone who does not follow has nothing to clear.
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { changeMyThreadRow } from "#core/server/utils/thread-follows";

export default defineEventHandler(async (event) => {
  const { userId } = await requireAuthenticatedUser(event);
  const body = await readBody(event).catch(() => null);
  const orgId = requireOrgId(body?.orgId);
  const collection = String(body?.target_collection ?? "").trim();
  const targetId = String(body?.target_id ?? "").trim();
  if (!collection || !targetId) throw createError({ statusCode: 400, message: "target_collection and target_id are required" });
  const row = await changeMyThreadRow({ orgId, userId, collection, targetId, patch: { unread: false, mentioned: false, last_read_at: new Date().toISOString() } });
  return { ok: true, following: !!row, muted: row?.muted ?? false };
});
