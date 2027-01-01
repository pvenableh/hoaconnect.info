/**
 * POST /api/org/money/budgets — { orgId, year, fund?, from } makes the draft
 * budget of one fiscal year and fund (docs/plan-finance-dashboard.md §5a).
 * `from` fills its lines: last year's actual figures (the finances reader's,
 * `buildFinances`, Past Years' statement months included), last year's budget, or nothing. An admin or the Treasurer.
 * Operating's "Bank and processing fees" starts from the fee estimate (docs/spec-payout-clarity.md §7.2).
 * One budget per year and fund (`scope_key`, 409); Operating is stored with no
 * fund.
 */
import { createItems, deleteItem } from "@directus/sdk";
import { z } from "zod";
import { operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { startFromLines, unlabelledSpending } from "#core/shared/finance/budget";
import { booksStartFrom, booksStartSpecs } from "#core/shared/bank/past-rows";
import { pastYearsSpec, readStatementYears, statementYearsOf } from "#core/server/utils/statement-years";
import { yearlyShares } from "#core/shared/finance/covered-months";
import { buildFinances, fiscalMonths } from "#core/shared/reporting/finances";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { coveredFeesOf, financeAllocations, financeRowSpecs } from "#core/server/utils/finance-rows";
import { budgetFundId, budgetOut, fundsOnIn, linesOf, readBudgetContext, requireBudgetWriter, yearLabelOf } from "#core/server/utils/budgets";
import { gateOn, requireAnyModule } from "#core/server/utils/addons";
import { ensureFunds, resolveFund } from "#core/server/utils/funds";
import { feeEstimateFrom, feeEstimateSpecs } from "#core/server/utils/fee-estimate";
import { currentPayerCents } from "#core/shared/billing/fee-estimate";
import { localIsoDate } from "#core/shared/org-timezone";
import { orgTimeZone } from "#core/shared/org-timezone";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    year: z.number().int().min(2000).max(2100),
    fund: z.string().uuid("That isn't a valid fund.").nullable().optional(),
    from: z.enum(["actuals", "budget", "blank"], { message: "Pick what to start from." }),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, year, from } = parsed.data;

  // Today in UTC: the estimate's twelve months do not turn on the community's zone.
  const ctx = await readBudgetContext(event, orgId, feeEstimateSpecs(orgId, localIsoDate("UTC", new Date())));
  requireBudgetWriter(ctx);
  await requireAnyModule(event, orgId, ["expenses", "financial_reports"]);
  ctx.funds = await ensureFunds(orgId, ctx.funds);
  ctx.operatingId = operatingFundOf(ctx.funds as FundRow[]);
  const fund = await resolveFund(orgId, parsed.data.fund, ctx.funds, fundsOnIn(ctx));
  const stored = fund.id === ctx.operatingId ? null : String(fund.id);

  const taken = () => createError({ statusCode: 409, message: `There is already a ${yearLabelOf(ctx, year)} budget for ${fund.name}.` });
  if (ctx.budgets.some((b) => Number(b.fiscal_year) === year && budgetFundId(ctx, b) === fund.id)) throw taken();

  const previous = ctx.budgets.find((b) => Number(b.fiscal_year) === year - 1 && budgetFundId(ctx, b) === fund.id);
  if (from === "budget" && !previous) {
    throw createError({ statusCode: 400, message: `There is no ${yearLabelOf(ctx, year - 1)} budget for ${fund.name}.` });
  }
  // The estimate is Operating's, where online payment fees are spent; a community not taking payments has none.
  let bankFeesCents: number | null = null;
  if (from !== "budget" && fund.id === ctx.operatingId && gateOn(ctx.org, "payments")) {
    const { estimate, fee } = feeEstimateFrom(ctx.read, ctx.today);
    bankFeesCents = currentPayerCents(estimate, fee);
  }
  let actuals = null;
  if (from === "actuals") {
    // A second read, only for this: every other budget route needs no money rows.
    const rows = (await readItemsBatch({ ...financeRowSpecs(orgId), ...booksStartSpecs(orgId), pastYears: pastYearsSpec(orgId) } as any)) as Record<string, any[]>;
    // As the Finances page reads last year: a month before the books' start is its bank statements'.
    const booksStart = booksStartFrom(rows);
    const years = statementYearsOf(rows.pastYears, "board", ctx.startMonth, booksStart).filter((y) => y.year < year);
    const past = years.length ? await readStatementYears(orgId, years, "board", ctx.startMonth, ctx.operatingId, booksStart) : null;
    const spent = buildFinances({
      viewer: "board",
      mode: modeOfOrg(ctx.org as never, isStripeLiveMode()),
      ...financeAllocations(rows.allocations ?? []),
      expenses: (rows.expenses ?? []) as any[],
      funds: ctx.funds,
      startMonth: ctx.startMonth,
      today: ctx.today,
      year: year - 1,
      fund: String(fund.id),
      booksStart,
      pastYears: past?.years,
      totalsOnly: !gateOn(ctx.org, "expenses"),
      // Online payment fees the community covered are last year's spending too (docs/spec-payout-clarity.md §6.2);
      // with an estimate they are left out, and the estimate stands in for them (§7.2).
      coveredFees: bankFeesCents == null ? coveredFeesOf(rows.transactions, { operatingFundId: ctx.operatingId ?? null, timeZone: orgTimeZone(ctx.org as never) }) : [],
    });
    // A payment for more than a year counts one year's share of it (docs/spec-finance-dashboard.md §9).
    actuals = { ...spent, byCategory: yearlyShares(spent.byCategory, spent.covered ?? [], fiscalMonths(year, ctx.startMonth)) };
  }
  const lines = startFromLines(from, { actuals, previous: previous ? linesOf(ctx, String(previous.id)) : null, bankFeesCents });
  const nothingRecorded = from === "actuals" && !startFromLines(from, { actuals }).length;

  let row: any;
  try {
    row = await createAs(
      "budgets",
      {
        organization: orgId,
        fiscal_year: year,
        fund: stored,
        scope_key: `${orgId}:${year}:${stored ?? "operating"}`,
        state: "draft",
        started_from: from,
      },
      ctx.userId,
      { query: { fields: ["id", "fiscal_year", "fund", "state", "started_from"] } }
    );
  } catch (e: any) {
    // The unique key: someone else made it between our read and this write.
    if (e?.errors?.[0]?.extensions?.code === "RECORD_NOT_UNIQUE") throw taken();
    throw e;
  }
  if (lines.length) {
    const directus = getTypedDirectus();
    try {
      await directus.request(createItems("budget_lines" as never, lines.map((l) => ({ ...l, organization: orgId, budget: row.id })) as never));
    } catch (e) {
      await directus.request(deleteItem("budgets" as never, row.id as never)).catch(() => undefined);
      throw e;
    }
  }
  return { budget: { ...budgetOut(ctx, row), lines }, nothingRecorded, notLabelled: actuals ? unlabelledSpending(actuals) : 0 };
});
