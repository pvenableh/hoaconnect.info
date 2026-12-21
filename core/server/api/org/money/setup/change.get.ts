/**
 * GET /api/org/money/setup/change?orgId=&to=&start= — what a change of setup
 * would do (docs/spec-payment-options.md §6.5). Writes nothing.
 */
import { isCalendarDay } from "#core/shared/receivables/record";
import { paymentContext } from "#core/server/utils/payment-settings";
import { readChangePlan, SETUPS } from "#core/server/utils/setup-change";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = String(query.orgId ?? "");
  const ctx = await paymentContext(event, orgId, "admin");
  const to = SETUPS.find((s) => s === query.to);
  const start = String(query.start ?? "");
  if (!to || !isCalendarDay(start)) throw createError({ statusCode: 400, message: "Pick the new setup and a start date." });
  const { links: _links, ...plan } = await readChangePlan(ctx, { to, start });
  return plan;
});
