/**
 * GET /api/org/funds/between?orgId= — the Transfers screen
 * (docs/plan-payment-options.md §3.4): money sitting in another fund's account
 * and the loans between funds. Names no payer. money:read or money:enter (an
 * admin, a board seat, a manager with the billing grant): the last records the move at
 * the bank. Nothing is written.
 */
import { localIsoDate } from "#core/shared/org-timezone";
import { readTransfersScreen } from "#core/server/utils/transfers-screen";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const canMove = await canMoveFunds(event, orgId);
  if (!canMove && !(await canReadMoney(event, orgId))) throw createError({ statusCode: 403, message: "Board or admin access required" });
  await requireAnyModule(event, orgId, ["payments", "funds"]);
  const demo = await isDemoOrg(orgId);
  if (!(await fundsOnFor(event, orgId))) return { lines: [], loans: [], loansOn: false, funds: [], canMove, demo };
  return { ...(await readTransfersScreen(orgId, localIsoDate("America/New_York", new Date()))), canMove, demo };
});
