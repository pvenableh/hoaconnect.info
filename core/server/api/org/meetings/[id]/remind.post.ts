/**
 * POST /api/org/meetings/:id/remind — send a meeting's reminder now
 * (docs/plan-ux-rollout.md W11.1's Send Reminder).
 *
 *   { orgId, dryRun?: boolean }
 *
 * The server decides who it reaches: the meeting's audience as the automatic
 * meeting reminder reads it (everyone, owners, tenants, or the board), minus
 * anyone already reminded of it on the community's day. It goes out as the
 * automatic reminder does (bell, push and the reminder-meeting.mjml email;
 * no email in a demo community) and is written to `hoa_reminder_log`.
 * `dryRun` counts and sends nothing (the confirm's count). Only a published,
 * scheduled meeting still ahead (409 otherwise).
 *
 *   → { success, dryRun, sent, skipped, audience }
 *
 * Admin, the `meetings` grant, or a helper or committee holding it.
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { requireMeetingsWork } from "#core/server/utils/meeting-access";
import { orgAudienceUserIds } from "#core/server/utils/notification-events";
import { remindMeetingNow } from "#core/server/utils/remind-now";
import { reminderSchema, sendReminder } from "#core/server/utils/reminders";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = requireOrgId(body.orgId);
  const meetingId = String(getRouterParam(event, "id") ?? "").trim();
  if (!meetingId) throw createError({ statusCode: 400, message: "id is required" });
  await requireMeetingsWork(event, orgId);

  const directus = getTypedDirectus();
  const provisioned = await reminderSchema(directus);
  const result = await remindMeetingNow(
    { directus, send: sendReminder, provisioned, audienceUserIds: orgAudienceUserIds },
    { orgId, meetingId, dryRun: body.dryRun === true }
  );
  return { success: true, ...result };
});
