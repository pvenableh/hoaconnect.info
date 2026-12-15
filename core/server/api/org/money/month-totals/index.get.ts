/**
 * GET /api/org/money/month-totals?orgId= — what the month sheet opens with
 * (docs/spec-finance-dashboard.md §6.4): every typed month with its lines,
 * balance and statement, the open funds, and each year's source. An admin or
 * the Treasurer. Says only that a year has recorded expenses, never how much.
 */
import { endedMonths, monthYear, type MonthTotalsAnswer } from "#core/shared/finance/month-totals";
import { linesOfMonth, readMonthContext, statementFileFor } from "#core/server/utils/month-totals";

export default defineEventHandler(async (event): Promise<MonthTotalsAnswer> => {
  await requireUserSession(event);
  const ctx = await readMonthContext(event, String(getQuery(event).orgId ?? ""));
  const all = [...endedMonths(ctx.today), ...ctx.rows.map((r) => String(r.month))];
  const years = [...new Set(all.map((m) => monthYear(m, ctx.startMonth)))].sort((a, b) => b - a);
  return {
    today: ctx.today,
    startMonth: ctx.startMonth,
    funds: ctx.funds,
    months: ctx.rows.map((r) => {
      const fileId = statementFileFor(r, "board");
      return {
        month: r.month,
        lines: linesOfMonth(r),
        closingBalance: Number(r.closing_balance) || 0,
        setAside: !!r.set_aside_at,
        statement: fileId ? { fileId, title: String(r.statement.title ?? "Statement"), open: r.statement.audience === "owners" } : null,
      };
    }),
    years: years.map((year) => ({ year, label: ctx.labelOf(year), ...ctx.factsOf(year) })),
  };
});
