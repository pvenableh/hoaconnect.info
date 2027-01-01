/**
 * GET /api/org/money/budgets?orgId=&year= — a fiscal year's budgets, one per
 * fund at most, with their lines (docs/plan-finance-dashboard.md §5a). Without
 * `year`, the current one. An owner gets adopted budgets of owner-visible
 * funds only; a draft is the board's. Who and the module: utils/budgets.ts.
 */
import { operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { budgetOut, fundsOnIn, readBudgetContext, visibleBudgets, yearLabelOf } from "#core/server/utils/budgets";
import { requireAnyModule } from "#core/server/utils/addons";
import { prepaidNotesFor, prepaidSpecs } from "#core/server/utils/prepaid-notes";
import { gateOn } from "#core/server/utils/addons";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const ctx = await readBudgetContext(event, orgId, prepaidSpecs(orgId));
  await requireAnyModule(event, orgId, ["expenses", "financial_reports"]);
  const year = /^\d{4}$/.test(String(q.year ?? "")) ? Number(q.year) : ctx.currentYear;

  const operating = operatingFundOf(ctx.funds as FundRow[]);
  let funds = ctx.funds.filter((f) => (ctx.viewer !== "owner" || f.owner_visible) && (fundsOnIn(ctx) || f.id === operating));
  const rows = visibleBudgets(ctx).map((b) => budgetOut(ctx, b));
  const shown = new Set(funds.map((f) => f.id));
  // A closed fund stays in the list only for a year it has a budget.
  funds = funds.filter((f) => f.status !== "closed" || rows.some((b) => b.fundId === f.id && b.year === year));

  const prepaid = prepaidNotesFor(ctx.read, {
    year,
    startMonth: ctx.startMonth,
    owner: ctx.viewer === "owner",
    ownersSeeVendors: ctx.org?.owners_see_vendors === true,
    members: ctx.read.members ?? [],
    operatingId: operating,
  }).filter((n) => n.fundId == null || shown.has(n.fundId));

  return {
    year,
    yearLabel: yearLabelOf(ctx, year),
    currentYear: ctx.currentYear,
    years: [...new Set([ctx.currentYear - 1, ctx.currentYear, ctx.currentYear + 1, year, ...rows.map((b) => b.year)])].sort((a, b) => b - a),
    startMonth: ctx.startMonth,
    today: ctx.today,
    canWrite: ctx.viewer === "writer",
    /** Operating's budget carries the fee estimate under its bank fees line. */
    operatingFundId: operating,
    /** The PDF is filed under Financial reports, so adopting offers it only there. */
    reportsOn: gateOn(ctx.org, "financial_reports"),
    funds: funds.length
      ? funds.map((f) => ({ id: String(f.id), name: String(f.name || "Operating"), closed: f.status === "closed" }))
      : [{ id: null as string | null, name: "Operating", closed: false }],
    budgets: rows.filter((b) => b.year === year && (b.fundId == null || shown.has(b.fundId))),
    /** Payments that cover many months, said under their category's line; in no figure. */
    prepaid,
    /** Funds with a budget the year before, for "Start from last year's budget". */
    previous: rows.filter((b) => b.year === year - 1).map((b) => b.fundId),
  };
});
