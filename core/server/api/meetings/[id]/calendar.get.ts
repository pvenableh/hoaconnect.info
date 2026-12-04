/**
 * GET /api/meetings/:id/calendar — the meeting as an .ics file.
 *
 * What the meeting reminder's "Add to calendar" button opens. Member-gated like
 * the other id-trusting routes: the caller must belong to the meeting's
 * community, and a meeting they may not see (unpublished, or its audience does
 * not reach them; docs/spec-meeting-audience.md) is not found.
 */
import { readItem } from "@directus/sdk";
import { buildMeetingIcs } from "#core/shared/meetings/ics";
import { meetingViewerOf } from "#core/server/utils/meeting-audience";
import { meetingVisibleTo } from "#core/shared/meetings/audience";

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, message: "id is required" });

  await requireAuthenticatedUser(event);

  const directus = getTypedDirectus();
  let m: any;
  try {
    m = await directus.request(
      readItem("hoa_meetings", id, {
        fields: ["id", "title", "meeting_date", "location", "is_published", "target_audience", { organization: ["id", "name"] }] as any,
      })
    );
  } catch {
    m = null;
  }
  if (!m) throw createError({ statusCode: 404, message: "Meeting not found" });

  const org = typeof m.organization === "string" ? { id: m.organization, name: null } : m.organization;
  if (!org?.id) throw createError({ statusCode: 404, message: "Meeting not found" });
  const { context, allowed } = await getRoleContext(event, org.id);
  const viewer = meetingViewerOf(context);
  // Another community's meeting is not found, as one the caller may not see is.
  if ((!allowed && !viewer.works) || !meetingVisibleTo(m, viewer)) throw createError({ statusCode: 404, message: "Meeting not found" });

  const ics = buildMeetingIcs({ id: m.id, title: m.title, startsAt: m.meeting_date, location: m.location, orgName: org.name });
  if (!ics) throw createError({ statusCode: 404, message: "This meeting has no date" });

  setResponseHeader(event, "Content-Type", "text/calendar; charset=utf-8");
  setResponseHeader(event, "Content-Disposition", `attachment; filename="meeting-${m.id}.ics"`);
  setResponseHeader(event, "Cache-Control", "private, no-store");
  return ics;
});
