/**
 * GET /api/org/meetings/[id]/rsvp?orgId= — the caller's RSVP to one meeting and
 * the counts so far. Anyone the community lets in (an admin with no membership
 * row gets the counts and no `mine`); rows are read with the app token (no
 * role reads hoa_meeting_rsvps directly).
 *
 * A meeting the caller may not see (unpublished, or its audience does not
 * reach them; docs/spec-meeting-audience.md) is a 404. The caller's role
 * context, the meeting and its RSVPs are ONE Directus request, and nothing is
 * returned before the check.
 */
import { rsvpCounts, rsvpOpen } from "#core/shared/meetings/rsvp";
import { meetingByIdSpec, readMeetingCaller, requireVisibleMeeting } from "#core/server/utils/meeting-audience";

export default defineEventHandler(async (event) => {
  const meetingId = String(getRouterParam(event, "id") || "");
  const orgId = String(getQuery(event).orgId || "");
  if (!meetingId || !orgId) throw createError({ statusCode: 400, statusMessage: "id and orgId are required" });

  const { context, viewer, rows } = await readMeetingCaller(event, orgId, {
    meeting: meetingByIdSpec(orgId, meetingId, ["status", "meeting_date"]),
    rsvps: {
      collection: "hoa_meeting_rsvps",
      filter: { organization: { _eq: orgId }, meeting: { _eq: meetingId } },
      fields: ["member", "response"],
      limit: -1,
    },
  });
  const meeting = requireVisibleMeeting(rows.meeting?.[0], orgId, viewer);

  const mine = context.membershipId
    ? rows.rsvps.find((r) => (typeof r.member === "object" ? r.member?.id : r.member) === context.membershipId)?.response ?? null
    : null;
  return { mine, counts: rsvpCounts(rows.rsvps), open: rsvpOpen(meeting, Date.now()) };
});
