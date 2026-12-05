/**
 * POST /api/org/financial-reports — upload a reference report
 * (docs/spec-finance-levels.md §4). Multipart: `orgId`, `file` (a PDF, 4 MB at
 * most), `report_type`, `period_end`, and optionally `period_start`, `title`,
 * `source`, `audience`, `notes`, `publish` ("true" to publish now).
 *
 * Writers: an admin, a board seat with money:enter, a manager with the
 * Documents grant. The file goes in through `storeRecordUpload` (Records ›
 * Financial reports, marked `record-financial-report`, as the sender's). The
 * row is a draft unless `publish` is true; `fiscal_year` is written from
 * `period_end` and the org's `fiscal_year_start_month`. The author is set in a
 * second write (createAs). Publishing writes the ledger entry only: no bell or
 * email (Decided 9).
 */
import { deleteFiles } from "@directus/sdk";
import { buildFinancialReportPublishedEntry } from "#core/shared/ledger/entries";
import { defaultReportTitle } from "#core/shared/finance/reports";

const field = (parts: Array<{ name?: string; data: Buffer }>, name: string): string | undefined => {
  const v = parts.find((p) => p.name === name)?.data.toString("utf8").trim();
  return v === "" ? undefined : v;
};

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const orgId = field(parts, "orgId") ?? "";
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const { viewer, org } = await readReportContext(event, orgId);
  requireReportWriter(viewer);

  const parsed = createReportFields.safeParse({
    report_type: field(parts, "report_type"),
    period_start: field(parts, "period_start") ?? null,
    period_end: field(parts, "period_end"),
    title: field(parts, "title"),
    source: field(parts, "source"),
    audience: field(parts, "audience"),
    notes: field(parts, "notes") ?? null,
    publish: field(parts, "publish") === "true",
  });
  if (!parsed.success) throw reportBodyError(parsed);
  const f = parsed.data;
  if (f.period_start && f.period_start > f.period_end) throw createError({ statusCode: 400, message: "The period starts after it ends." });

  const filePart = parts.find((p) => p.name === "file" && p.filename);
  const file = await storeFinancialReportFile(orgId, viewer.userId, filePart);
  await addOrgStorageUsage(orgId, filePart?.data.length ?? 0);

  const publish = f.publish === true;
  const now = new Date().toISOString();
  let row: any;
  try {
    row = await createAs(
      "hoa_financial_reports",
      {
        organization: orgId,
        title: f.title || defaultReportTitle(f.report_type, f.period_start ?? null, f.period_end),
        report_type: f.report_type,
        period_start: f.period_start ?? null,
        period_end: f.period_end,
        fiscal_year: fiscalYearFor(f.period_end, org),
        file: file.id,
        source: f.source ?? "board",
        status: publish ? "published" : "draft",
        audience: f.audience ?? "owners",
        notes: f.notes ?? null,
        published_at: publish ? now : null,
        published_by: publish ? viewer.userId : null,
      },
      viewer.userId,
      { query: { fields: [...REPORT_FIELDS] } }
    );
  } catch (e) {
    // Nothing names the file; it would be served to no one, but do not leave it behind.
    await getTypedDirectus().request((deleteFiles as any)([file.id])).catch(() => undefined);
    await addOrgStorageUsage(orgId, -(filePart?.data.length ?? 0));
    throw e;
  }

  let recorded: boolean | null = null;
  if (publish) {
    recorded = await recordReportEntry(
      buildFinancialReportPublishedEntry({
        organizationId: orgId,
        organizationName: org?.name ?? null,
        report: subjectOf(row),
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: now,
      })
    );
    // Ask the HOA: ingestItem never throws; the guard is for a failure before its own try.
    await ingestItem("hoa_financial_reports", String(row.id), { userId: viewer.userId }).catch((e) =>
      console.warn("[financial-reports] index failed:", e?.message ?? e)
    );
  }
  return { report: reportOut(row, false), recorded };
});
