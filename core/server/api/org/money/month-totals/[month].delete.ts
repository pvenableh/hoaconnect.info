/**
 * DELETE /api/org/money/month-totals/[month] — { orgId, reason }: take a typed
 * month back (docs/spec-finance-dashboard.md §6.4). An admin or the Treasurer.
 * The statement is withdrawn and shut to owners first, then the month goes;
 * its figures stay in the Community Ledger with the reason.
 */
import { deleteItem, updateItem } from "@directus/sdk";
import { monthName } from "#core/shared/finance/month-totals";
import { linesOfMonth, monthParam, readMonthContext, reasonOf, recordMonthEvent, setMonthTotalsOn } from "#core/server/utils/month-totals";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const month = monthParam(event);
  const body = ((await readBody(event).catch(() => null)) ?? {}) as { orgId?: unknown; reason?: unknown };
  const ctx = await readMonthContext(event, String(body.orgId ?? ""));
  const row = ctx.rows.find((r) => r.month === month);
  if (!row) throw createError({ statusCode: 404, message: `${monthName(month)} has no typed figures.` });
  const reason = reasonOf(body.reason, "Say why this month is being removed.");

  const directus = getTypedDirectus();
  if (row.statement?.id) {
    await directus.request(updateItem("hoa_financial_reports" as never, row.statement.id as never, { status: "withdrawn", audience: "board" } as never, { fields: ["id"] } as never));
  }
  await directus.request(deleteItem("month_totals" as never, row.id as never));
  if (ctx.rows.length === 1) await setMonthTotalsOn(ctx, false);
  const recorded = await recordMonthEvent(event, ctx, { kind: "removed", month, reason, lines: linesOfMonth(row), closingBalance: Number(row.closing_balance) || 0 });
  return { removed: true, recorded };
});
