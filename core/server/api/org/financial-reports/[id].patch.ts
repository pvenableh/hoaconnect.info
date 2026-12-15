/**
 * PATCH /api/org/financial-reports/[id] — { orgId, report: { title?,
 * report_type?, period_start?, period_end?, source?, audience?, notes?,
 * status?: "published" | "withdrawn", reason? } } (docs/spec-finance-levels.md
 * §4). Writers only (an admin, a board seat with money:enter, a manager with
 * Documents).
 *
 * `status: "published"` publishes a draft; `"withdrawn"` withdraws a published
 * report and needs a `reason`. A withdrawn report stays on record and no
 * longer changes. Each writes its ledger entry (visible to owners when the
 * audience is owners) and nothing else: no bell or email. A change to
 * `period_end` rewrites `fiscal_year`.
 *
 * A typed month's statement (docs/spec-finance-dashboard.md §6.5) keeps its
 * status, type and dates: the month owns them (409). Who may open it follows
 * the month sheet's rule, an admin or the Treasurer, and writes the same
 * board-only ledger line. It is never indexed.
 */
import { updateItem } from "@directus/sdk";
import { monthName } from "#core/shared/finance/month-totals";
import { recordMonthEvent } from "#core/server/utils/month-totals";
import { buildFinancialReportPublishedEntry, buildFinancialReportWithdrawnEntry } from "#core/shared/ledger/entries";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const id = String(getRouterParam(event, "id") || "");
  const parsed = patchReportBody.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw reportBodyError(parsed);
  const { orgId, report: patch } = parsed.data;

  const { rows, viewer, org } = await readReportContext(event, orgId, {
    report: { collection: "hoa_financial_reports", filter: { _and: [{ id: { _eq: id } }, { organization: { _eq: orgId } }] }, fields: REPORT_FIELDS, limit: 1 },
    typedMonth: { collection: "month_totals", filter: { organization: { _eq: orgId }, statement: { _eq: id } }, fields: ["month"], limit: 1 },
  });
  requireReportWriter(viewer);
  const row = rows.report?.[0];
  if (!row) throw createError({ statusCode: 404, message: "Report not found." });
  if (row.status === "withdrawn") throw createError({ statusCode: 409, message: "A withdrawn report stays on record and can't change." });

  const month = rows.typedMonth?.[0]?.month as string | undefined;
  if (month) {
    if (patch.status || patch.report_type || patch.period_start !== undefined || patch.period_end) {
      throw createError({ statusCode: 409, message: `This statement belongs to ${monthName(month)}. Change it there, on Finances.` });
    }
    if (patch.audience && patch.audience !== row.audience && !viewer.bills) {
      throw createError({ statusCode: 403, message: "Only an admin or the Treasurer can change who opens a month's statement." });
    }
  }

  const next: Record<string, unknown> = {};
  for (const k of ["title", "report_type", "period_start", "period_end", "source", "audience", "notes"] as const) {
    if (patch[k] !== undefined) next[k] = patch[k];
  }
  const start = (next.period_start !== undefined ? next.period_start : row.period_start) as string | null;
  const end = (next.period_end ?? row.period_end) as string;
  if (start && start > end) throw createError({ statusCode: 400, message: "The period starts after it ends." });
  if (next.period_end !== undefined) next.fiscal_year = fiscalYearFor(end, org);

  const now = new Date().toISOString();
  let entryKind: "published" | "withdrawn" | null = null;
  if (patch.status === "published") {
    if (row.status !== "draft") throw createError({ statusCode: 409, message: "Only a draft can be published." });
    Object.assign(next, { status: "published", published_at: now, published_by: viewer.userId });
    entryKind = "published";
  } else if (patch.status === "withdrawn") {
    if (row.status !== "published") throw createError({ statusCode: 409, message: "Only a published report can be withdrawn." });
    if (!patch.reason) throw createError({ statusCode: 400, message: "Say why the report is withdrawn." });
    next.status = "withdrawn";
    entryKind = "withdrawn";
  }
  if (!Object.keys(next).length) throw createError({ statusCode: 400, message: "Nothing to change." });

  const saved = (await getTypedDirectus().request(
    updateItem("hoa_financial_reports" as never, id as never, next as never, { fields: [...REPORT_FIELDS] } as never)
  )) as any;
  const after = { ...row, ...saved };

  let recorded: boolean | null = null;
  if (entryKind) {
    const common = {
      organizationId: orgId,
      organizationName: org?.name ?? null,
      report: subjectOf(after),
      actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
      occurredAt: now,
    };
    recorded = await recordReportEntry(
      entryKind === "published" ? buildFinancialReportPublishedEntry(common) : buildFinancialReportWithdrawnEntry({ ...common, reason: patch.reason! })
    );
  }
  if (month) {
    if (patch.audience && patch.audience !== row.audience) recorded = await recordMonthEvent(event, { orgId, org }, { kind: "statement_access", month, open: patch.audience === "owners" });
    return { report: reportOut(after, false), recorded };
  }
  // Ask the HOA. Neither call throws; the catch covers anything before their own try.
  // Withdrawn leaves the index; a published report is re-read on any edit (audience, title, period).
  // If that fails, the old chunks stay, and owners still get none of a closed report: retrieveRagContext checks the report itself.
  try {
    if (after.status === "withdrawn") await removeItemChunks("hoa_financial_reports", id);
    else if (after.status === "published") await ingestItem("hoa_financial_reports", id, { userId: viewer.userId });
  } catch (e: any) {
    console.warn("[financial-reports] index update failed:", e?.message ?? e);
  }
  return { report: reportOut(after, false), recorded };
});
