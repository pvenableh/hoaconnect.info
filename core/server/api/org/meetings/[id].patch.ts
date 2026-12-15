/**
 * PATCH /api/org/meetings/:id — { orgId, …the meeting's fields }: edit a
 * meeting. Admin, the `meetings` grant, or a helper or committee holding it;
 * 404 for a meeting of another community. The organization never changes.
 * Unpublishing takes back its unread "scheduled" notices: members can't open it.
 * `agenda` and `minutes` in the body are ignored (see below). Changing its audience takes back those of the people it no longer reaches.
 */
import { updateItem } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { meetingRow, parseMeetingBody, requireMeetingsWork, requireOrgMeeting } from "#core/server/utils/meeting-access";
import { withdrawMeetingNoticesOutside } from "#core/server/utils/meeting-audience-default";
import { refreshPaperPdfs } from "#core/server/utils/meeting-paper-file";
import { withdrawItemNotifications } from "#core/server/utils/notify";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  await requireMeetingsWork(event, orgId);
  const body = parseMeetingBody(raw);
  const before = await requireOrgMeeting(orgId, id);
  // `agenda` and `minutes` are the posted papers' plain-text mirrors: the paper's own post route writes them, never this edit.
  const { agenda: _agendaMirror, minutes: _minutesMirror, ...row } = meetingRow(body);
  await getTypedDirectus().request(updateItem("hoa_meetings" as any, id, row as any));
  if (!body.is_published) await withdrawItemNotifications("hoa_meetings", id);
  else if ((before.target_audience ?? "all") !== body.target_audience) await withdrawMeetingNoticesOutside(orgId, [id], body.target_audience);
  // The stored agenda and minutes PDFs print the title, date, place and video link: draw them again so they stay current.
  // The papers are not revised and nobody is told.
  await refreshPaperPdfs(orgId, id, (session.user as { id?: string } | undefined)?.id ?? "");
  return { meeting: { id } };
});
