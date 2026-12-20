/**
 * GET /api/org/past-books/years/:year/summary.pdf?orgId — the year summary,
 * with how the old records compare (docs/spec-past-books.md §8.3, §13).
 *
 * Who: admins, `money:read`, the bookkeeper; then payments or funds.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { documentBrand } from "#core/server/utils/document-brand";
import { renderMoneyPdf, sendPdf } from "#core/server/utils/money-pdf";
import { readPastReport, reportYear } from "#core/server/utils/past-report";
import { summaryDoc } from "#core/server/utils/past-report-files";

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const data = await readPastReport(event, orgId, year, { helper: true });
  const doc = summaryDoc(data.report);
  return sendPdf(event, await renderMoneyPdf(doc, await documentBrand(data.read.orgName?.[0])), doc.filename);
});
