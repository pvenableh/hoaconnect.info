/**
 * GET /api/org/comments/mentionable?orgId=&collection=&id=&comment= — who a
 * comment's @ list offers: the people an @mention there would notify
 * (mentionablePeople, core/server/utils/comment-access.ts), never the caller.
 * `comment`: the comment being edited. One request to Directus.
 *
 * → { people: [{ id, name, avatar, email? }], notes: string[] | null }
 *
 * `notes` narrows the list when Internal note is on, and is null for a caller
 * who may not read internal notes. `email` is for the community's admins. A
 * thread the caller may not read is a 404, as one that does not exist.
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { mentionablePeople } from "#core/server/utils/comment-access";

const one = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const q = getQuery(event);
  const orgId = requireOrgId(q.orgId);
  const collection = one(q.collection);
  const id = one(q.id);
  if (!collection || !id) throw createError({ statusCode: 400, message: "collection and id are required" });

  const found = await mentionablePeople(
    orgId,
    { collection, id, commentId: one(q.comment) || null },
    { userId: String((session.user as { id?: string } | undefined)?.id ?? ""), appAdmin: isAppAdminSession(session) }
  );
  if (!found) throw createError({ statusCode: 404, message: "No such conversation in this community." });
  return found;
});
