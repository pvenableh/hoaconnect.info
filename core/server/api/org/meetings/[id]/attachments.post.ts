/**
 * POST /api/org/meetings/:id/attachments — multipart: `orgId`, `file`. Attach
 * one file to the meeting: a PDF (4 MB at most) or a JPEG, PNG or WebP image
 * (4 MB at most, capped and re-encoded). Admin, the `meetings` grant, or a
 * helper or committee holding it; 404 for another community's meeting.
 *
 * Stored with the app's token in Records › Meetings, marked `record-meeting`
 * (core/server/utils/meeting-files.ts), and linked through hoa_meetings_files.
 * The link is labelled agenda, minutes or other from the file's name; the editor
 * can change it ([fileId].patch.ts).
 * So it is served only through the asset proxy, to whoever the meeting reaches
 * (mayOpenMeetingFile), an image included: never by its bare Directus URL.
 */
import { createItem } from "@directus/sdk";
import { readForArea, requireOrgId } from "#core/server/utils/area-reads";
import { removeMeetingFiles, storeMeetingAttachment } from "#core/server/utils/meeting-files";
import { MAX_MEETING_ATTACHMENTS, meetingAttachmentOut } from "#core/shared/meetings/files";
import { suggestFileKind } from "#core/shared/meetings/missing-papers";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

export default defineEventHandler(async (event) => {
  const parts = (await readMultipartFormData(event)) ?? [];
  const field = (name: string) => parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim() ?? "";
  const orgId = requireOrgId(field("orgId"));
  const meetingId = String(getRouterParam(event, "id") ?? "").trim();
  if (!meetingId) throw createError({ statusCode: 400, message: "id is required" });

  const { rows } = await readForArea(event, orgId, "meetings", {
    meeting: { collection: "hoa_meetings", filter: { id: { _eq: meetingId } }, fields: ["id", "organization"], limit: 1 },
    links: { collection: "hoa_meetings_files", filter: { hoa_meetings_id: { _eq: meetingId } }, fields: ["id"], limit: MAX_MEETING_ATTACHMENTS + 1 },
  });
  const meeting = rows.meeting?.[0];
  if (!meeting || idOf(meeting.organization) !== orgId) throw createError({ statusCode: 404, message: "Meeting not found" });
  if ((rows.links ?? []).length >= MAX_MEETING_ATTACHMENTS) {
    throw createError({ statusCode: 409, message: `A meeting holds ${MAX_MEETING_ATTACHMENTS} attachments at most. Remove one first.` });
  }

  const session = await getUserSession(event);
  const userId = String((session?.user as { id?: unknown } | undefined)?.id ?? "");
  const stored = await storeMeetingAttachment(orgId, userId, parts.find((p) => p.name === "file" && p.filename));
  const kind = suggestFileKind(stored.filename);
  let link: any;
  try {
    link = await getTypedDirectus().request(
      createItem("hoa_meetings_files" as never, { hoa_meetings_id: meetingId, directus_files_id: stored.id, kind } as never)
    );
  } catch (e) {
    await removeMeetingFiles(orgId, [stored.id]);
    throw e;
  }
  return {
    attachment: meetingAttachmentOut({
      id: link?.id,
      kind,
      directus_files_id: { id: stored.id, type: stored.type, filename_download: stored.filename, filesize: stored.bytes },
    }),
  };
});
