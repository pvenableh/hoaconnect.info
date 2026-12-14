/**
 * GET /api/org/past-books/years/:year/summary.csv?orgId[&part=compared] —
 * `past-<year>.csv`, every labelled line of the year for the accountant, or
 * `past-<year>-compared.csv`, the comparison with the old records
 * (docs/spec-past-books.md §8.3, §13).
 *
 * Who: admins, `money:read`, the bookkeeper; then payments or funds.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { refusePast } from "#core/server/utils/past-books";
import { readPastReport, reportYear } from "#core/server/utils/past-report";
import { comparedCsv, linesCsv } from "#core/server/utils/past-report-files";

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const query = getQuery(event);
  const orgId = await bankOrgId(event, query.orgId);
  const data = await readPastReport(event, orgId, year, { helper: true });
  const compared = query.part === "compared";
  if (compared && !data.report.compare) refusePast(404, "no_old_records", "There are no old records to compare for this year.");
  setHeader(event, "Content-Type", "text/csv; charset=utf-8");
  setHeader(event, "Content-Disposition", `attachment; filename="past-${year}${compared ? "-compared" : ""}.csv"`);
  setHeader(event, "Cache-Control", "private, no-store");
  return compared ? comparedCsv(data) : linesCsv(data);
});
