/**
 * GET /api/org/meetings/audience-default?orgId= — who a new board meeting is
 * open to by default, and how many existing board meetings differ. Admins only
 * (docs/spec-meeting-audience.md).
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { loadFeatureOrg } from "#core/server/utils/features";
import { meetingAudienceDefaultView, readBoardMeetings } from "#core/server/utils/meeting-audience-default";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = requireOrgId(getQuery(event).orgId);
  await requireAdminAccess(event, orgId);
  const org = await loadFeatureOrg(orgId);
  return meetingAudienceDefaultView(org.modules, await readBoardMeetings(orgId));
});
