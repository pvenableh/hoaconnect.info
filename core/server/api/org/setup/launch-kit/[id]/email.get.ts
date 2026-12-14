/**
 * GET /api/org/setup/launch-kit/[id]/email?memberId= — the email one household
 * would get, rendered; nothing is sent (spec-payments-onboarding §4.4, §7:
 * 5.3b sends). Whoever may see the kit.
 */
import { draftEmail, householdOf, launchForKit } from "#core/server/utils/launch-kit";

export default defineEventHandler(async (event) => {
  const { ctx } = await launchForKit(event, String(getRouterParam(event, "id") ?? ""), "read");
  setHeader(event, "Cache-Control", "private, no-store");
  return draftEmail(ctx, householdOf(ctx, String(getQuery(event).memberId ?? "")));
});
