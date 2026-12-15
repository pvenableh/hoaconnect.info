/**
 * PUT /api/org/meetings/:id/quorum — { orgId, quorum: "met" | "not_met" | null }:
 * whether the meeting had a quorum, as recorded by a person (docs/plan-meeting-papers.md
 * §4). null is "not recorded". Admin, the `meetings` grant, or a helper or committee
 * holding it; 404 for a meeting of another community.
 *
 * It writes this one field and nothing else: the meeting PATCH takes a whole meeting
 * and would overwrite whatever someone else changed since the page loaded. It belongs
 * to the meeting, not to the paper's blocks, so the minutes are not marked changed and
 * an approval stands. Posted papers are drawn again so the PDF prints it; nobody is told.
 */
import * as sdk from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { requireMeetingsWork, requireOrgMeeting } from "#core/server/utils/meeting-access";
import { refreshPaperPdfs } from "#core/server/utils/meeting-paper-file";
import { quorumBody } from "#core/shared/meetings/paper/quorum";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = await readBody(event).catch(() => null);
  const orgId = requireOrgId(body?.orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  await requireMeetingsWork(event, orgId);

  const parsed = quorumBody.safeParse(body);
  if (!parsed.success) throw createError({ statusCode: 400, message: "Choose quorum present, no quorum or not recorded." });
  const { quorum } = parsed.data;

  await requireOrgMeeting(orgId, id);
  await getTypedDirectus().request((sdk as any).updateItem("hoa_meetings", id, { quorum }));
  // Posted minutes print it: draw them again (not revised, nobody told).
  await refreshPaperPdfs(orgId, id, (session.user as { id?: string } | undefined)?.id ?? "");
  return { quorum };
});
