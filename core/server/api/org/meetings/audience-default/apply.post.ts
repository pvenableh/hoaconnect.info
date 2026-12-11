/**
 * POST /api/org/meetings/audience-default/apply — { orgId, audience, count }:
 * give the existing board meetings the community's default audience. Admins only.
 *
 * `audience` and `count` are what the admin confirmed. If the default or the
 * meetings changed since, nothing is written and the answer is a 409 with the
 * new count. A meeting set to tenants or the board alone is left as it is
 * (meetingsToReaudience). Narrowing also takes back the unread notices of
 * people the meetings no longer reach; opening them up notifies no one.
 */
import { updateItems } from "@directus/sdk";
import { z } from "zod";
import { isMeetingAudienceDefault, meetingAudienceDefaultOf, meetingsToReaudience } from "#core/shared/meetings/default-audience";
import { loadFeatureOrg } from "#core/server/utils/features";
import { meetingAudienceDefaultView, readBoardMeetings, withdrawMeetingNoticesOutside } from "#core/server/utils/meeting-audience-default";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    audience: z.string().refine(isMeetingAudienceDefault, "Pick Owners only or Everyone."),
    count: z.number().int().nonnegative(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, audience, count } = parsed.data;
  await requireAdminAccess(event, orgId);

  const org = await loadFeatureOrg(orgId);
  const meetings = await readBoardMeetings(orgId);
  const current = meetingAudienceDefaultOf(org.modules);
  const targets = meetingsToReaudience(meetings, current);
  if (current !== audience || targets.length !== count) {
    throw createError({
      statusCode: 409,
      message: "The meetings or the setting changed since you looked. Check the count and try again.",
      data: meetingAudienceDefaultView(org.modules, meetings),
    });
  }
  if (!targets.length) return { changed: 0, audience };

  const ids = targets.map((m) => String(m.id));
  await getTypedDirectus().request(updateItems("hoa_meetings" as never, ids as never, { target_audience: audience } as never));
  await withdrawMeetingNoticesOutside(orgId, targets.filter((m) => m.is_published === true).map((m) => String(m.id)), audience);
  return { changed: ids.length, audience };
});
