/**
 * GET /api/org/past-books/years/:year/summary?orgId — the year summary, the
 * per-home grid and the comparison with the old records, with the rows behind
 * every total (docs/spec-past-books.md §7, §8, §13). Money in cents.
 *
 * Who: admins, `money:read`, the bookkeeper; then payments or funds.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { readPastReport, reportYear } from "#core/server/utils/past-report";

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  return (await readPastReport(event, orgId, year, { helper: true })).report;
});
