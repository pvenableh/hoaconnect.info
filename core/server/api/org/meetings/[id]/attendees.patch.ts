/**
 * PATCH /api/org/meetings/:id/attendees — change the attendance or role of
 * people already on a meeting. Admin, the `meetings` grant, or a helper or
 * committee holding it; 404 for a meeting of another community.
 *
 * Body: { orgId, attendees: [{ id, attendance?, role_at_meeting? }] }, `id`
 * being the attendee row's. A row that isn't this meeting's refuses the whole
 * request before anything is written. Only the fields named are set, so sending
 * the same change again leaves the same rows.
 */
import * as sdk from "@directus/sdk";
import { readItems } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { requireMeetingsWork, requireOrgMeeting } from "#core/server/utils/meeting-access";
import { updateAttendeesBody } from "#core/shared/meetings/attendee-writes";
import { refreshPaperPdfs } from "#core/server/utils/meeting-paper-file";

// Not in the SDK's typed exports for an untyped collection (as in bank/sync.ts).
const updateItemsBatch = (collection: string, data: Array<Record<string, unknown>>) => (sdk as any).updateItemsBatch(collection, data);

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = await readBody(event).catch(() => null);
  const orgId = requireOrgId(body?.orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  await requireMeetingsWork(event, orgId);

  const parsed = updateAttendeesBody.safeParse(body);
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the attendees." });
  const { attendees } = parsed.data;

  await requireOrgMeeting(orgId, id);
  const directus = getTypedDirectus();
  const ids = attendees.map((a) => a.id);
  const found = (await directus.request(
    readItems("hoa_meeting_attendees" as any, {
      filter: { _and: [{ id: { _in: ids } }, { meeting: { _eq: id } }] },
      fields: ["id"],
      limit: -1,
    } as any)
  )) as unknown as { id: string }[];
  const here = new Set((found ?? []).map((r) => r.id));
  if (ids.some((a) => !here.has(a))) throw createError({ statusCode: 404, message: "Attendee not found" });

  await directus.request(updateItemsBatch("hoa_meeting_attendees", attendees));
  // Posted minutes print the attendance: draw them again (not revised, nobody told).
  await refreshPaperPdfs(orgId, id, (session.user as { id?: string } | undefined)?.id ?? "");
  return { updated: ids };
});
