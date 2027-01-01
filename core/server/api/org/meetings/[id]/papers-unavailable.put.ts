/**
 * PUT /api/org/meetings/:id/papers-unavailable — { orgId, paper: "agenda" |
 * "minutes", unavailable: boolean }: say a past meeting's agenda or minutes
 * will not turn up, so nothing asks for them again, or take that back. Admin,
 * the `meetings` grant, or a helper or committee holding it; 404 for a meeting
 * of another community. Writes that one field and nothing else.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { requireOrgId } from "#core/server/utils/area-reads";
import { requireMeetingsWork, requireOrgMeeting } from "#core/server/utils/meeting-access";

const bodySchema = z.object({ paper: z.enum(["agenda", "minutes"]), unavailable: z.boolean() });

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = await readBody(event).catch(() => null);
  const orgId = requireOrgId(body?.orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  await requireMeetingsWork(event, orgId);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) throw createError({ statusCode: 400, message: "Choose the agenda or the minutes." });
  const { paper, unavailable } = parsed.data;
  await requireOrgMeeting(orgId, id);
  await getTypedDirectus().request(updateItem("hoa_meetings" as never, id as never, { [`${paper}_unavailable`]: unavailable } as never));
  return { paper, unavailable };
});
