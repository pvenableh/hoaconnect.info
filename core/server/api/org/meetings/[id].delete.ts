/**
 * DELETE /api/org/meetings/:id?orgId= — delete a meeting. Admin, the
 * `meetings` grant, or a helper or committee holding it; 404 for a meeting of
 * another community. Its unread "scheduled" notices are archived with it, or
 * they'd badge Meetings for a meeting nobody can open. Its own attachments
 * (marked `record-meeting`) are deleted with it; a library document that was
 * attached stays in the library.
 */
import { deleteItem, readItems } from "@directus/sdk";
import { removeMeetingFiles } from "#core/server/utils/meeting-files";
import { requireOrgId } from "#core/server/utils/area-reads";
import { requireMeetingsWork, requireOrgMeeting } from "#core/server/utils/meeting-access";
import { withdrawItemNotifications } from "#core/server/utils/notify";

/** The agenda's and minutes' PDFs go with the papers (cascade). The collection may not exist yet: then there are none. */
async function paperPdfFiles(meetingId: string): Promise<unknown[]> {
  try {
    return (await getTypedDirectus().request(readItems("hoa_meeting_papers" as any, { filter: { meeting: { _eq: meetingId } }, fields: ["pdf_file"], limit: -1 } as any))) as unknown[];
  } catch {
    return [];
  }
}

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = requireOrgId(getQuery(event).orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  await requireMeetingsWork(event, orgId);
  await requireOrgMeeting(orgId, id);
  const directus = getTypedDirectus();
  const [links, own, papers] = await Promise.all([
    directus.request(readItems("hoa_meetings_files" as any, { filter: { hoa_meetings_id: { _eq: id } }, fields: ["directus_files_id"], limit: -1 } as any)),
    directus.request(readItems("hoa_meetings" as any, { filter: { id: { _eq: id } }, fields: ["notice_file", "recording_file"], limit: 1 } as any)),
    paperPdfFiles(id),
  ]);
  const fileIds = [
    ...((links ?? []) as any[]).map((l) => l?.directus_files_id),
    ...((own ?? []) as any[]).flatMap((m) => [m?.notice_file, m?.recording_file]),
    ...((papers ?? []) as any[]).map((p) => p?.pdf_file),
  ]
    .map((v) => (v == null ? null : typeof v === "string" ? v : (v.id ?? null)))
    .filter((v): v is string => !!v);
  await directus.request(deleteItem("hoa_meetings" as any, id));
  // The links went with the meeting (on delete cascade); now the files nobody names.
  await removeMeetingFiles(orgId, fileIds);
  await withdrawItemNotifications("hoa_meetings", id);
  return { deleted: id };
});
