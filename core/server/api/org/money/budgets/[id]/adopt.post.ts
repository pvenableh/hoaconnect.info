/**
 * POST /api/org/money/budgets/[id]/adopt — multipart `orgId`, optionally
 * `adopted_on` (the day the board voted; today by default) and `file` (the
 * budget PDF, 4 MB). An admin or the Treasurer
 * (docs/plan-finance-dashboard.md §5a).
 *
 * The PDF is filed as a published Budget report of the fiscal year (Financial
 * reports), for owners when they may read this budget, else for the board; it
 * needs that module. A budget with no lines cannot be adopted (400), and an
 * adopted one is not adopted again (409). The report's id comes from the
 * budget, so a double press or a retry after a failure files one report, with
 * the PDF last sent.
 *
 * `expect_date_updated` (the budget's stamp the sheet opened with) is the
 * save-time check: a budget whose lines changed since answers 409 `changed`.
 */
import { createHash } from "node:crypto";
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { fiscalYearRange } from "#core/shared/finance/reports";
import { buildFinancialReportPublishedEntry } from "#core/shared/ledger/entries";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { requireAnyModule, requireModule } from "#core/server/utils/addons";
import { REPORT_FIELDS, recordReportEntry, storeFinancialReportFile, subjectOf } from "#core/server/utils/financial-reports";
import { assertUnchanged, noteSave } from "#core/server/utils/assert-unchanged";
import { budgetById, budgetFundId, budgetOut, fundNameOf, ownersSeeFund, readBudgetContext, requireBudgetWriter, yearLabelOf } from "#core/server/utils/budgets";

const field = (parts: Array<{ name?: string; data: Buffer }>, name: string): string | undefined => {
  const v = parts.find((p) => p.name === name)?.data.toString("utf8").trim();
  return v === "" ? undefined : v;
};

/** The id of the report a budget's PDF is filed as. */
const reportIdFor = (budgetId: string): string => {
  const h = createHash("sha256").update(`budget-report:${budgetId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const id = String(getRouterParam(event, "id") || "");
  const parts = (await readMultipartFormData(event)) ?? [];
  const orgId = field(parts, "orgId") ?? "";
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const ctx = await readBudgetContext(event, orgId);
  requireBudgetWriter(ctx);
  await requireAnyModule(event, orgId, ["expenses", "financial_reports"]);
  const budget = budgetById(ctx, id);
  const current = budgetOut(ctx, budget);
  if (current.state === "adopted") throw createError({ statusCode: 409, message: "This budget is already adopted." });
  if (!current.lines.length) throw createError({ statusCode: 400, message: "Add at least one line before adopting." });
  if (parts.some((p) => p.name === "expect_date_updated")) {
    await assertUnchanged("budgets", id, { date_updated: field(parts, "expect_date_updated") ?? null });
  }

  const day = z.string().date().safeParse(field(parts, "adopted_on") ?? ctx.today);
  if (!day.success) throw createError({ statusCode: 400, message: "Use a date like 2026-11-18." });
  if (day.data > ctx.today) throw createError({ statusCode: 400, message: "The board can't have adopted it in the future." });
  const adoptedOn = day.data;

  const filePart = parts.find((p) => p.name === "file" && p.filename);
  let reportId: string | null = null;
  let document: { title: string; fileId: string } | null = null;
  if (filePart) {
    await requireModule(event, orgId, "financial_reports");
    const file = await storeFinancialReportFile(orgId, ctx.userId, filePart);
    await addOrgStorageUsage(orgId, filePart.data.length);
    const fundId = budgetFundId(ctx, budget);
    const period = fiscalYearRange(current.year, ctx.startMonth);
    const now = new Date().toISOString();
    const title = `${yearLabelOf(ctx, current.year)} ${fundNameOf(ctx, fundId)} budget`;
    reportId = reportIdFor(id);
    const report = await createAs<any>(
      "hoa_financial_reports",
      {
        id: reportId,
        organization: orgId,
        title,
        report_type: "budget",
        period_start: period.start,
        period_end: period.end,
        fiscal_year: current.year,
        file: file.id,
        source: "board",
        status: "published",
        audience: ownersSeeFund(ctx, fundId) ? "owners" : "board",
        published_at: now,
        published_by: ctx.userId,
      },
      ctx.userId,
      { query: { fields: [...REPORT_FIELDS] } }
    ).catch(async (e) => {
      if (!isRecordNotUnique(e)) throw e;
      // Filed by an earlier press that did not finish: keep the one report, with this PDF. Its Ledger line is written already.
      await getTypedDirectus().request(updateItem("hoa_financial_reports" as never, reportId as never, { file: file.id } as never, { fields: ["id"] } as never));
      return null;
    });
    document = { title, fileId: file.id };
    if (report) await recordReportEntry(
      buildFinancialReportPublishedEntry({
        organizationId: orgId,
        organizationName: ctx.org?.name ?? null,
        report: subjectOf(report),
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: now,
      })
    );
    // Ask the HOA: ingestItem never throws; the guard is for a failure before its own try.
    await ingestItem("hoa_financial_reports", reportId, { userId: ctx.userId }).catch((e) => console.warn("[budgets] index failed:", e?.message ?? e));
  }

  await getTypedDirectus().request(
    updateItem("budgets" as never, id as never, { state: "adopted", adopted_on: adoptedOn, ...(reportId ? { document: reportId } : {}) } as never, { fields: ["id"] } as never)
  );
  await noteSave(event, orgId, "budgets", id);
  return { budget: { ...current, state: "adopted" as const, adoptedOn, document } };
});
