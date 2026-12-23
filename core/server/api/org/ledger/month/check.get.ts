/**
 * GET /api/org/ledger/month/check?orgId=&period=YYYY-MM
 *
 * The month check (docs/spec-month-close.md §2; package C.1): per bank account the books' balance, the bank's,
 * and only what does not match. Recomputed on every read until the month is signed off. Behind FUND_LEDGER=1.
 * 404 when the community keeps no ledger. Read by an admin or anyone holding a books grant (the grants, not the board seat, decide).
 */
import { requireCloseContext, ledgerDirectus } from "#core/server/utils/month-close-route";
import { loadMonthCheck } from "#core/server/utils/month-check";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  // Who sees the books (spec-month-close §7): an admin, or a holder of any grant (each implies books_view).
  const ctx = await requireCloseContext(event, orgId);
  const admin = await checkAdminAccess(event, orgId).then((r: { isAdmin?: boolean }) => !!r?.isAdmin, () => false);
  if (!admin && !ctx.actor?.grants.has("books_view")) throw createError({ statusCode: 403, message: "The month check is for people who can see the books." });
  const period = String(getQuery(event).period ?? "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw createError({ statusCode: 400, message: "Use a month like 2026-11." });
  const view = await loadMonthCheck(ledgerDirectus(), orgId, period);
  if (!view) throw createError({ statusCode: 404, message: "This community does not keep its books here." });
  // The checker is never offered sign-off for the same month (spec §3.1); the signoff route refuses it as well.
  return { ...view, youChecked: !!ctx.actor?.userId && view.checkedBy === ctx.actor.userId };
})
