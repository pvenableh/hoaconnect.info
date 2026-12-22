/**
 * GET /api/org/ledger/month/check?orgId=&period=YYYY-MM
 *
 * The month check (docs/spec-month-close.md §2; package C.1): per bank account the books' balance, the bank's,
 * and only what does not match. Recomputed on every read until the month is signed off. Behind FUND_LEDGER=1.
 * 404 when the community keeps no ledger. Read by anyone who may read the money.
 */
import { loadMonthCheck } from "#core/server/utils/month-check";

export default defineEventHandler(async (event) => {
  const orgId = await requireMoneyRead(event);
  const period = String(getQuery(event).period ?? "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw createError({ statusCode: 400, message: "Use a month like 2026-11." });
  const view = await loadMonthCheck(getTypedDirectus(), orgId, period);
  if (!view) throw createError({ statusCode: 404, message: "This community does not keep its books here." });
  return view;
})
