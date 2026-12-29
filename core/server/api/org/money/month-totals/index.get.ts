/**
 * GET /api/org/money/month-totals?orgId= — what the month sheet opens with
 * (docs/spec-finance-dashboard.md §6.4): every typed month with its lines,
 * balance and statement, the open funds, and what is known about each month
 * (docs/spec-finance-year-parts.md §2.3). An admin or the Treasurer. Says only
 * that a month has recorded money, never how much.
 */
import { endedMonths, type MonthTotalsAnswer } from "#core/shared/finance/month-totals";
import { linesOfMonth, readMonthContext, statementFileFor, statementMonthsOf } from "#core/server/utils/month-totals";

export default defineEventHandler(async (event): Promise<MonthTotalsAnswer> => {
  await requireUserSession(event);
  const ctx = await readMonthContext(event, String(getQuery(event).orgId ?? ""));
  const all = [...new Set([...endedMonths(ctx.today), ...ctx.rows.map((r) => String(r.month))])];
  const statements = await statementMonthsOf(ctx);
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
    facts: Object.fromEntries(all.map((m) => [m, { ...ctx.factsOf(m), statements: statements.has(m) }])),
  };
});
