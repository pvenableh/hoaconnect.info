/**
 * DELETE /api/org/meetings/:id?orgId= — delete a meeting. Admin, the
 * `meetings` grant, or a helper or committee holding it; 404 for a meeting of
 * another community. Its unread "scheduled" notices are archived with it, or
 * they'd badge Meetings for a meeting nobody can open.
 */
import { deleteItem } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { requireMeetingsWork, requireOrgMeeting } from "#core/server/utils/meeting-access";
import { withdrawItemNotifications } from "#core/server/utils/notify";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = requireOrgId(getQuery(event).orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  await requireMeetingsWork(event, orgId);
  await requireOrgMeeting(orgId, id);
  await getTypedDirectus().request(deleteItem("hoa_meetings" as any, id));
  await withdrawItemNotifications("hoa_meetings", id);
  return { deleted: id };
});
