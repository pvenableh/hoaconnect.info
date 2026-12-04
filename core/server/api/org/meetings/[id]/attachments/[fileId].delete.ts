/**
 * DELETE /api/org/meetings/:id/attachments/:fileId?orgId= — take an
 * attachment off the meeting. The file is deleted too when it is the
 * meeting's own (marked `record-meeting`) and no meeting names it any more;
 * a library document that was attached is only detached. Admin, the
 * `meetings` grant, or a helper or committee holding it; 404 for another
 * community's meeting or a file the meeting does not have.
 */
import { deleteItems } from "@directus/sdk";
import { readForArea, requireOrgId } from "#core/server/utils/area-reads";
import { removeMeetingFiles } from "#core/server/utils/meeting-files";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

export default defineEventHandler(async (event) => {
  const orgId = requireOrgId(getQuery(event).orgId);
  const meetingId = String(getRouterParam(event, "id") ?? "").trim();
  const fileId = String(getRouterParam(event, "fileId") ?? "").trim();
  if (!meetingId || !fileId) throw createError({ statusCode: 400, message: "id and fileId are required" });

  const { rows } = await readForArea(event, orgId, "meetings", {
    meeting: { collection: "hoa_meetings", filter: { id: { _eq: meetingId } }, fields: ["id", "organization"], limit: 1 },
    links: {
      collection: "hoa_meetings_files",
      filter: { hoa_meetings_id: { _eq: meetingId }, directus_files_id: { _eq: fileId } },
      fields: ["id"],
      limit: -1,
    },
  });
  const meeting = rows.meeting?.[0];
  if (!meeting || idOf(meeting.organization) !== orgId) throw createError({ statusCode: 404, message: "Meeting not found" });
  const links = (rows.links ?? []).map((l) => String(l.id));
  if (!links.length) throw createError({ statusCode: 404, message: "That file isn't attached to this meeting." });

  await getTypedDirectus().request(deleteItems("hoa_meetings_files" as never, links as never));
  const deleted = await removeMeetingFiles(orgId, [fileId]);
  return { detached: fileId, deleted: deleted.includes(fileId) };
});
