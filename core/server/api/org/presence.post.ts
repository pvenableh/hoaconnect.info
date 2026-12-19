/**
 * POST /api/org/presence — editing presence (plan-inbox-and-presence §3.1).
 *
 * Body: { orgId, target_collection, target_id, leaving? }
 * → { others: [{ id, name, avatar }] }
 *
 * Staff of that org only (admin, active board seat, the org's manager); anyone
 * else is a 403 and nothing is written. A beat is one write (update the row by
 * its `presence_key`, creating it the first time) and one read of the other
 * fresh rows on the same target. `leaving` deletes my row and reads nothing.
 * Best-effort: if `hoa_presence` is unavailable the answer is `{ others: [] }`.
 */
import { createItem, deleteItems, readItems, updateItems } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { isCallerActiveBoardMember } from "#core/server/utils/channel-enrollment";
import { getManagerGrants } from "#core/server/utils/manager-access";
import { memberNamesFor } from "#core/server/utils/member-names";
import { editingSince, presenceKey } from "#core/shared/presence/rules";

const one = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export default defineEventHandler(async (event) => {
  const { userId } = await requireAuthenticatedUser(event);
  const body = await readBody(event).catch(() => ({}) as any);
  const orgId = requireOrgId(body?.orgId);
  const collection = one(body?.target_collection);
  const id = one(body?.target_id);
  if (!collection || !id) throw createError({ statusCode: 400, message: "target_collection and target_id are required" });
  const leaving = body?.leaving === true;

  const directus = getTypedDirectus();
  const admin = await checkAdminAccess(event, orgId);
  const staff =
    admin.isAdmin ||
    (await isCallerActiveBoardMember(event, directus, userId, orgId)) ||
    !!(await getManagerGrants(event, orgId));
  if (!staff) throw createError({ statusCode: 403, message: "Only staff of this community can edit here." });

  const key = presenceKey(orgId, userId, collection, id);
  try {
    if (leaving) {
      await directus.request(deleteItems("hoa_presence" as never, { filter: { presence_key: { _eq: key } } } as never));
      return { others: [] };
    }

    const now = new Date();
    const stamp = now.toISOString();
    const touched = (await directus.request(
      updateItems("hoa_presence" as never, { filter: { presence_key: { _eq: key } } } as never, { beat_at: stamp } as never)
    )) as unknown[];
    if (!touched?.length) {
      await directus.request(
        createItem("hoa_presence" as never, {
          presence_key: key,
          organization: orgId,
          user: userId,
          target_collection: collection,
          target_id: id,
          beat_at: stamp,
        } as never)
      );
    }

    const rows = (await directus.request(
      readItems("hoa_presence" as never, {
        filter: {
          organization: { _eq: orgId },
          target_collection: { _eq: collection },
          target_id: { _eq: id },
          user: { _neq: userId },
          beat_at: { _gte: editingSince(now) },
        } as never,
        fields: ["user.id", "user.first_name", "user.last_name", "user.avatar"] as never,
        limit: 25,
      })
    )) as any[];
    const names = await memberNamesFor(orgId, rows.map((r) => r.user?.id));
    const others = rows
      .map((r) => r.user)
      .filter((u) => u?.id)
      .map((u) => ({ id: u.id as string, name: names.get(u.id) || [u.first_name, u.last_name].filter(Boolean).join(" ") || "Someone", avatar: (u.avatar as string | null) ?? null }));
    return { others };
  } catch (e: any) {
    console.warn("[org/presence] unavailable:", e?.message || e);
    return { others: [] };
  }
});
