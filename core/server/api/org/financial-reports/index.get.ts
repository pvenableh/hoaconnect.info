/**
 * GET /api/org/financial-reports?orgId=&fiscalYear= — reference reports
 * (docs/spec-finance-levels.md §3, §4).
 *
 * Two shapes from one batch read (the memberships, the org row, the reports):
 *   - owner: published reports whose audience is `owners`, nothing else;
 *   - books (an admin, a board seat, a manager with the Documents grant): every
 *     report with drafts and withdrawn, `viewer.canWrite`, and the
 *     required-postings checklist for the current fiscal year, shown to
 *     writers only.
 * The role is decided first, then the `financial_reports` module (404
 * `module_off`). Every read carries the org filter.
 */
import { fiscalYearOf, groupReportsByYear, requiredPostings } from "#core/shared/finance/reports";
import { featureOn } from "#core/shared/finance/levels";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const fyRaw = q.fiscalYear == null || q.fiscalYear === "" ? null : Number(q.fiscalYear);
  if (fyRaw !== null && !Number.isInteger(fyRaw)) throw createError({ statusCode: 400, message: "fiscalYear is a year, like 2026." });

  const { rows, viewer, org } = await readReportContext(event, orgId, {
    reports: {
      collection: "hoa_financial_reports",
      filter: { organization: { _eq: orgId } },
      fields: REPORT_FIELDS,
      sort: ["-period_end", "-date_created"],
      limit: -1,
    },
  });

  const all = (rows.reports ?? []).filter((r) => (r.organization?.id ?? r.organization) === orgId);
  const visible = all.filter((r) => mayReadReport(viewer, r));
  const years = [...new Set(visible.map((r) => r.fiscal_year as number))].sort((a, b) => b - a);
  const shown = fyRaw === null ? visible : visible.filter((r) => r.fiscal_year === fyRaw);
  const fundsOn = featureOn(org?.modules, "funds");
  const today = new Date().toISOString().slice(0, 10);

  if (!viewer.readsBooks) {
    return { shape: "owner", fiscalYears: years, groups: groupReportsByYear(shown).map((g) => ({ fiscalYear: g.fiscalYear, reports: g.reports.map(ownerReportOut) })), viewer: { canWrite: false } };
  }
  const fiscalYear = fyRaw ?? fiscalYearOf(today, startMonthOf(org));
  return {
    shape: "books",
    fiscalYears: years,
    groups: groupReportsByYear(shown).map((g) => ({ fiscalYear: g.fiscalYear, reports: g.reports.map((r) => reportOut(r, fundsOn)) })),
    // Counted from published reports only, across every year read.
    checklist: viewer.writes ? { fiscalYear, items: requiredPostings(all, fiscalYear, today) } : null,
    viewer: { canWrite: viewer.writes },
  };
});
