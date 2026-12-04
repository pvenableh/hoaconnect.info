/**
 * GET /api/org/meetings/:id/comments?orgId= — the thread on one meeting
 * (docs/spec-meeting-audience.md). A meeting the caller may not see
 * (unpublished, or its audience does not reach them) is a 404, as is another
 * community's. The caller's role context, the meeting and its comments are ONE
 * Directus request; who sees which comment is `meetingCommentsFor`.
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { meetingByIdSpec, meetingCommentsFor, meetingCommentsSpec, readMeetingCaller, requireVisibleMeeting } from "#core/server/utils/meeting-audience";

export default defineEventHandler(async (event) => {
  const orgId = requireOrgId(getQuery(event).orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const session = await requireUserSession(event);
  const { viewer, rows } = await readMeetingCaller(event, orgId, {
    meeting: meetingByIdSpec(orgId, id),
    comments: meetingCommentsSpec(orgId, id),
  });
  requireVisibleMeeting(rows.meeting?.[0], orgId, viewer);
  return { comments: meetingCommentsFor(rows.comments ?? [], viewer, String(session.user?.id ?? "")) };
});
