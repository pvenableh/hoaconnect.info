/**
 * GET /api/org/setup/payments-launch?orgId= — "Go live with payments": each
 * step done or not, what a person marked, and whether email is private
 * (spec-payments-onboarding §5.4). Admins and board seats (money:read), with
 * payments on. One batched read; writes nothing.
 */
import { launchViewer, paymentsLaunchAnswer, readPaymentsLaunch } from "#core/server/utils/payments-launch";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const ctx = await readPaymentsLaunch(orgId);
  const viewer = await launchViewer(event, ctx);
  if (!viewer.canRead) throw createError({ statusCode: 403, message: "Board or admin access required" });
  await requireAnyModule(event, orgId, ["payments"]);
  return paymentsLaunchAnswer(ctx, viewer);
});
