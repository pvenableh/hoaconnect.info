/**
 * PUT /api/org/money/month-totals/[month] — multipart `orgId`, `lines` (JSON),
 * `closing_balance`, `open` ("true": every member may open the statement),
 * `file` (the bank statement, a PDF) and, for a month already published,
 * `reason` (docs/spec-finance-dashboard.md §6.4). An admin or the Treasurer.
 *
 * Publishing is the only save: a new month needs its PDF, filed as a published
 * Bank statement whose audience is the board unless `open` is true. The PDF is
 * never indexed for Ask (rag-ingest.ts) and its filing writes no
 * `financial_report_published`, which owners can read. Sends nothing.
 *
 * 409 for a month that has not ended, one that is shared from Past Years or set
 * aside (`typingRefusal`), and a month someone else published first.
 */
import { deleteItem, updateItem } from "@directus/sdk";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { defaultReportTitle } from "#core/shared/finance/reports";
import { changedMonthLines, monthEnd, monthName, monthScopeKey, monthYear, parseAmount, readMonthLines, typingRefusal } from "#core/shared/finance/month-totals";
import { storeFinancialReportFile } from "#core/server/utils/financial-reports";
import { dropStatementFile, linesOfMonth, monthParam, readMonthContext, reasonOf, recordMonthEvent, setMonthTotalsOn, statementFileFor } from "#core/server/utils/month-totals";

const field = (parts: Array<{ name?: string; data: Buffer }>, name: string): string | undefined => {
  const v = parts.find((p) => p.name === name)?.data.toString("utf8").trim();
  return v === "" ? undefined : v;
};
const json = (text: string | undefined): unknown => {
  try {
    return JSON.parse(text ?? "");
  } catch {
    return null;
  }
};

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const month = monthParam(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const ctx = await readMonthContext(event, field(parts, "orgId") ?? "");
  const { orgId, userId } = ctx;

  if (monthEnd(month) >= ctx.today) throw createError({ statusCode: 409, message: `${monthName(month)} hasn't ended yet.` });
  const year = monthYear(month, ctx.startMonth);
  const refused = typingRefusal(monthName(month), ctx.factsOf(month));
  if (refused) throw createError({ statusCode: 409, message: refused });

  // A fund closed since the month was typed may stay in it.
  const row = ctx.rows.find((r) => r.month === month) ?? null;
  const before = linesOfMonth(row);
  const fundIds = new Set([...ctx.funds.map((f) => f.id), ...before.map((l) => l.fund)].filter((id): id is string => !!id));
  const lines = readMonthLines(json(field(parts, "lines")), fundIds);
  if (!lines) throw createError({ statusCode: 400, message: "Check the amounts and try again." });
  const closingText = field(parts, "closing_balance");
  const closing = parseAmount(closingText, true);
  if (closingText === undefined || Number.isNaN(closing)) throw createError({ statusCode: 400, message: "Type the closing balance from the bank statement." });
  const open = field(parts, "open") === "true";
  const audience = open ? "owners" : "board";
  const part = parts.find((p) => p.name === "file" && p.filename);
  const hasStatement = !!row && !!statementFileFor(row, "board");
  if (!part && !hasStatement) throw createError({ statusCode: 400, message: "Attach the month's bank statement as a PDF." });

  const changes = changedMonthLines(before, lines);
  const balanceFrom = row ? Number(row.closing_balance) || 0 : null;
  const wasOpen = hasStatement && row.statement.audience === "owners";
  const figuresChanged = !!changes.length || balanceFrom !== closing || !!part;
  if (row && !figuresChanged && wasOpen === open) return { month, changed: false, recorded: null };
  // Opening or closing the statement alone needs no reason; changing a published month does.
  const reason = row && figuresChanged ? reasonOf(field(parts, "reason"), "Say why this month is changing.") : null;

  const directus = getTypedDirectus();
  // Closing comes first: if anything after it fails, the statement is already shut.
  if (wasOpen && !open) await directus.request(updateItem("hoa_financial_reports" as never, row.statement.id as never, { audience } as never, { fields: ["id"] } as never));

  const file = part ? await storeFinancialReportFile(orgId, userId, part) : null;
  if (part) await addOrgStorageUsage(orgId, part.data.length);
  const stored = file ? { id: file.id, filesize: part!.data.length } : null;
  let reportId: string | null = hasStatement ? String(row.statement.id) : null;
  let filed: string | null = null;
  try {
    if (stored && !reportId) {
      const end = monthEnd(month);
      const report = (await createAs(
        "hoa_financial_reports",
        {
          organization: orgId,
          title: defaultReportTitle("bank_statement", `${month}-01`, end),
          report_type: "bank_statement",
          period_start: `${month}-01`,
          period_end: end,
          fiscal_year: year,
          file: stored.id,
          source: "bank",
          status: "published",
          audience,
          published_at: new Date().toISOString(),
          published_by: userId,
        },
        userId,
        { query: { fields: ["id"] } }
      )) as { id: string };
      reportId = filed = String(report.id);
    }
    const values = { lines, closing_balance: closing, statement: reportId };
    if (row) await directus.request(updateItem("month_totals" as never, row.id as never, values as never, { fields: ["id"] } as never));
    else await createAs("month_totals", { organization: orgId, month, scope_key: monthScopeKey(orgId, month), ...values }, userId, { query: { fields: ["id"] } });
  } catch (e) {
    // Nothing names a report made here, or its file: leave neither behind.
    if (filed) await directus.request(deleteItem("hoa_financial_reports" as never, filed as never)).catch(() => undefined);
    if (stored) await dropStatementFile(orgId, stored);
    if (isRecordNotUnique(e)) throw createError({ statusCode: 409, message: `Someone just published ${monthName(month)}. Open it again to see what they typed.` });
    throw e;
  }
  if (hasStatement && (stored || open !== wasOpen)) {
    await directus.request(
      updateItem("hoa_financial_reports" as never, reportId as never, { audience, ...(stored ? { file: stored.id } : {}) } as never, { fields: ["id"] } as never)
    );
    if (stored) await dropStatementFile(orgId, row.statement.file);
  }
  await setMonthTotalsOn(ctx, true);

  let recorded = true;
  if (!row) recorded = await recordMonthEvent(event, ctx, { kind: "published", month, lines, closingBalance: closing, open });
  else {
    if (figuresChanged) recorded = await recordMonthEvent(event, ctx, { kind: "changed", month, reason: reason!, changes, balance: { from: balanceFrom!, to: closing }, newStatement: !!part });
    if (open !== wasOpen) recorded = (await recordMonthEvent(event, ctx, { kind: "statement_access", month, open })) && recorded;
  }
  return { month, changed: true, recorded };
});
