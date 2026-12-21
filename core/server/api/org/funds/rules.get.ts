/**
 * GET /api/org/funds/rules?orgId= — what the fund sheets need to show Florida's
 * fund rules (docs/plan-payment-options.md §3.7): the law and each fund's tags,
 * purpose, notice and close-out. money:read or money:enter. `on: false` until
 * the fields exist (PAYMENT_OPTIONS).
 */
import { readFundRules } from "#core/server/utils/fund-rules";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  if (!(await canEnterMoney(event, orgId)) && !(await canReadMoney(event, orgId))) {
    throw createError({ statusCode: 403, message: "Board or admin access required" });
  }
  await requireAnyModule(event, orgId, ["payments", "funds"]);
  return readFundRules(orgId);
});
