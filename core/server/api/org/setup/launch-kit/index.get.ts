/**
 * GET /api/org/setup/launch-kit?orgId= — the current launch kit, its checks and
 * the households it would reach (spec-payments-onboarding §4.5, §7). Admins,
 * board seats and the bookkeeper of the books (money:read). Writes nothing.
 */
import { capabilitiesFor } from "#core/shared/permissions";
import { launchAnswer, readLaunch, requireLaunchRead } from "#core/server/utils/launch-kit";
import { orgHatsFrom } from "#core/server/utils/money-access";
import { seatsOfMembers } from "#core/server/utils/money-approvals";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const ctx = await readLaunch(orgId);
  await requireLaunchRead(event, ctx);
  const hats = await orgHatsFrom(event, ctx.members, seatsOfMembers(ctx.members, orgId));
  const canWrite = !ctx.org.is_demo && (hats.isAdmin || capabilitiesFor(hats.offices).includes("money:bill"));
  return launchAnswer(ctx, canWrite);
});
