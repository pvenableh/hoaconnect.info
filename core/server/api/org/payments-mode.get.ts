/**
 * GET /api/org/payments-mode?orgId= — the community's Stripe mode, for the
 * "Test mode" band and the pay sheet (docs/spec-payments-exact.md §7).
 * Members and the community's admins. `testMode` is true when the community
 * runs Stripe in test mode, by its own flag or because the platform does; the
 * sheet loads Stripe.js with that mode's publishable key.
 *
 * Until scripts/add-payment-fee-fields.ts is applied (PAYMENT_FEE_FIELDS=1)
 * nothing is read: every community is in the platform's mode.
 */
import { requireAdminAccess } from "#core/server/utils/admin-auth";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireMembership(event, orgId).catch(() => requireAdminAccess(event, orgId));
  const mode = await stripeModeFor(orgId);
  return { testMode: mode === "test", livemode: mode === "live" };
});
