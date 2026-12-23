/**
 * GET /api/org/ledger/month/line?orgId=
 *
 * The one line on Finances (docs/spec-month-close.md §4; package C.4): "November agrees with the bank", or
 * "November: 3 things to look at". Only people who hold a part in checking the books get it; owners never do.
 * 404 (so the page shows nothing) when the community keeps no ledger or nothing has ended yet.
 * Only the latest unsigned month is checked in detail; earlier ones are just named.
 */
import { loadMonthCheck } from "#core/server/utils/month-check";
import { requireCloseContext, ledgerDirectus } from "#core/server/utils/month-close-route";
import { monthLine, type MonthLineMonth } from "#core/shared/ledger/close/month-line";
import { prevPeriod } from "#core/shared/ledger/close/months";

export default defineEventHandler(async (event) => {
  const ctx = await requireCloseContext(event, String(getQuery(event).orgId ?? ""));
  const grants = ctx.actor?.grants;
  if (!ctx.actor || !grants?.size) throw createError({ statusCode: 404, message: "Nothing to show." });
  const canCheck = grants.has("month_check");
  const canSignOff = grants.has("month_signoff");
  const latest = prevPeriod(ctx.today.slice(0, 7));
  const start = ctx.booksStart ?? latest;
  const state = (p: string) => (ctx.periods.find((x) => x.period === p)?.state ?? "open") as MonthLineMonth["state"];
  const months: MonthLineMonth[] = ctx.periods.map((p) => ({ period: p.period, state: state(p.period), toLookAt: 0 }));
  if (latest >= start && state(latest) !== "signed_off") {
    const view = await loadMonthCheck(ledgerDirectus(), ctx.orgId, latest);
    const at = months.findIndex((m) => m.period === latest);
    const entry: MonthLineMonth = { period: latest, state: state(latest), toLookAt: view?.toLookAtCount ?? 0 };
    if (at >= 0) months[at] = entry;
    else months.push(entry);
  }
  const line = monthLine({ today: ctx.today, months, viewerCanCheck: canCheck, viewerCanSignOff: canSignOff, booksStartPeriod: start });
  if (!line) throw createError({ statusCode: 404, message: "Nothing to show." });
  return { line, canCheck, canSignOff, state: state(line.period) };
});
