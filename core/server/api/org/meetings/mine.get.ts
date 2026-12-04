/**
 * GET /api/org/meetings/mine?orgId= — the published meetings of the community
 * that reach the caller (docs/spec-meeting-audience.md), newest first, with
 * what the member meetings page, the feed and the home's Up next show.
 *
 * A meeting whose audience does not include the caller is left out, as an
 * unpublished one is; a board seat and whoever works meetings get every
 * published meeting. The caller's role context and the meetings are ONE
 * Directus request, and the audience is applied before anything is returned.
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { memberMeetingOut, publishedMeetingsSpec, readMeetingCaller, visibleMeetings } from "#core/server/utils/meeting-audience";

export default defineEventHandler(async (event) => {
  const orgId = requireOrgId(getQuery(event).orgId);
  const { viewer, rows } = await readMeetingCaller(event, orgId, { meetings: publishedMeetingsSpec(orgId) });
  return { meetings: visibleMeetings(rows.meetings, viewer).map(memberMeetingOut) };
});
