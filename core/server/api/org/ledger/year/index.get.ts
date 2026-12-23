/**
 * GET /api/org/ledger/year?orgId=&date=YYYY-MM-DD
 *
 * The year-close screen (docs/spec-month-close.md §5.1, §6.1; package C.3): where the fiscal year holding `date`
 * stands, what is in the way of closing, adjustments waiting, and unpaid bills the app can see. For anyone who
 * holds a grant over the books. Behind FUND_LEDGER=1.
 */
import { loadYearView } from "#core/server/utils/year-close";
import { closeRefusalToHttp, requireCloseContext, ledgerDirectus } from "#core/server/utils/month-close-route";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const ctx = await requireCloseContext(event, String(q.orgId ?? ""));
  if (!ctx.actor || ctx.actor.grants.size === 0) throw createError({ statusCode: 403, message: "You do not have a part in checking the books." });
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(q.date ?? "")) ? String(q.date) : ctx.today;
  try {
    return await loadYearView(ledgerDirectus(), ctx, date);
  } catch (e) {
    closeRefusalToHttp(e);
  }
});
