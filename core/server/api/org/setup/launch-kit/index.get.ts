/**
 * GET /api/org/setup/launch-kit?orgId= — the current launch kit, its checks and
 * the households it would reach (spec-payments-onboarding §4.5, §7). Admins,
 * board seats and the bookkeeper of the books (money:read). Writes nothing.
 * Once sent, `send` carries the send's counts (5.3b).
 */
import { capabilitiesFor } from "#core/shared/permissions";
import { launchAnswer, readLaunch, requireLaunchRead } from "#core/server/utils/launch-kit";
import { orgHatsFrom } from "#core/server/utils/money-access";
import { seatsOfMembers } from "#core/server/utils/money-approvals";
import { directusRecipientStore } from "#core/server/utils/email-send-queue";
import { launchSendStatus } from "#core/server/utils/launch-send";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const ctx = await readLaunch(orgId);
  await requireLaunchRead(event, ctx);
  const hats = await orgHatsFrom(event, ctx.members, seatsOfMembers(ctx.members, orgId));
  const canWrite = !ctx.org.is_demo && (hats.isAdmin || capabilitiesFor(hats.offices).includes("money:bill"));
  const answer = launchAnswer(ctx, canWrite);
  // The send's counts, read from its rows: held (private) rows are never counted as sent.
  const emailId = answer.kit?.emailId;
  const send = emailId ? await launchSendStatus(directusRecipientStore(getTypedDirectus()), emailId).catch(() => null) : null;
  return { ...answer, send };
});
