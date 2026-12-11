/**
 * PATCH /api/org/meetings/audience-default — { orgId, audience }: set who a new
 * board meeting is open to by default. Admins only. Merges one key into
 * `modules`; no existing meeting changes (that is ./apply, with a count).
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { MEETING_AUDIENCE_KEY, isMeetingAudienceDefault } from "#core/shared/meetings/default-audience";
import { loadFeatureOrg } from "#core/server/utils/features";
import { meetingAudienceDefaultView, readBoardMeetings } from "#core/server/utils/meeting-audience-default";
import { inOrgModulesQueue } from "#core/server/utils/org-modules-queue";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    audience: z.string().refine(isMeetingAudienceDefault, "Pick Owners only or Everyone."),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, audience } = parsed.data;
  await requireAdminAccess(event, orgId);

  const modules = await inOrgModulesQueue(orgId, async () => {
    const org = await loadFeatureOrg(orgId);
    const stored = org.modules && typeof org.modules === "object" ? (org.modules as Record<string, unknown>) : {};
    const next = { ...stored, [MEETING_AUDIENCE_KEY]: audience };
    if (stored[MEETING_AUDIENCE_KEY] !== audience) {
      await getTypedDirectus().request(updateItem("hoa_organizations" as never, orgId as never, { modules: next } as never));
    }
    return next;
  });
  return { ...meetingAudienceDefaultView(modules, await readBoardMeetings(orgId)), modules };
});
