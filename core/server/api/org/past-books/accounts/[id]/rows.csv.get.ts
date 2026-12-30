/**
 * GET /api/org/past-books/accounts/:id/rows.csv?orgId&statement=<import id> or
 * &year=<fiscal year> — `Date, Description, Amount` for QuickBooks
 * (docs/plan-bank-pdf-wizard.md, "Download as CSV").
 *
 * The rows are the account's stored rows dated in the period, whatever wrote
 * them, and only those before the books' start: later ones are not Past Years.
 *
 * Who: admins, `money:read`, the bookkeeper and a past books helper; then
 * payments or funds.
 */
import { bankOrgId, booksStartFrom } from "#core/server/utils/bank";
import { pastBooksGate, refusePast, statementSpecs, storedRowsOf } from "#core/server/utils/past-books";
import { startMonthOf } from "#core/server/utils/financial-reports";
import { fiscalYearRange } from "#core/shared/finance/reports";
import { bankRowsCsv } from "#core/shared/bank/past-csv";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await bankOrgId(event, query.orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim() || "-";
  const statement = String(query.statement ?? "");
  const year = Number(query.year);
  if (!statement && !(Number.isInteger(year) && year >= 1990 && year <= 2100)) refusePast(400, "bad_year", "Choose a year.");

  const { read } = await pastBooksGate(event, orgId, "canRead", "Past Years", { write: false, helper: true, specs: statementSpecs(orgId, id) });
  const account = read.account?.[0];
  // A hidden account too: its past rows show in the year these readers open.
  if (!account) return refusePast(404, "not_found", "Not found");
  const start = booksStartFrom(read);
  if (!start) return refusePast(404, "no_start", "Choose your books' start date first.");

  let from: string;
  let to: string;
  let label: string;
  if (statement) {
    const found = (read.imports ?? []).find((i) => String(i.id) === statement && i.state === "imported");
    if (!found?.period_start || !found.period_end) return refusePast(404, "not_found", "Not found");
    from = String(found.period_start).slice(0, 10);
    to = String(found.period_end).slice(0, 10);
    label = `statement-${to}`;
  } else {
    ({ start: from, end: to } = fiscalYearRange(year, startMonthOf(read.fiscalOrg?.[0])));
    label = `past-${year}`;
  }
  const rows = storedRowsOf(read.stored ?? []).filter((r) => r.date >= from && r.date <= to && r.date < start);

  const mask = String(account.mask ?? "").replace(/\D/g, "");
  setHeader(event, "Content-Type", "text/csv; charset=utf-8");
  setHeader(event, "Content-Disposition", `attachment; filename="${label}${mask ? `-${mask}` : ""}.csv"`);
  setHeader(event, "Cache-Control", "private, no-store");
  return bankRowsCsv(rows);
});
