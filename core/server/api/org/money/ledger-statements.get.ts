/**
 * GET /api/org/money/ledger-statements?orgId=&year=&probe= — the year's statements
 * from the fund ledger (docs/spec-month-close.md §6; package Y.1): the tier's set
 * first, then the other, with the tier read from the jurisdiction rules table.
 *
 * Who: behind FUND_LEDGER=1 and `ledgerScope` (404 otherwise), then the
 * `books_view` grant (an admin always; everyone else by a grant or the §7.3 defaults:
 * every board member, the treasurer, a manager with the billing grant; 403 otherwise). `probe=1` answers `{ on: true, manage }` and
 * reads nothing more: the Finances page asks it before offering the link.
 *
 * Statements are by fund and account only: no member, unit or charge leaves here.
 * Two Directus requests (readItemsBatch): who and what community, then the year's
 * lines with what they need. Read-only.
 */
import { isUuid } from "#core/shared/uuid";
import { ledgerScope } from "#core/shared/ledger/books/scope";
import { fiscalYearOf, fiscalYearRange } from "#core/shared/finance/reports";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { buildYearStatements } from "#core/server/utils/ledger-statements-data";
import { booksAccessFrom, oversightSpecs } from "#core/server/utils/books-access";

const YEAR = /^\d{4}$/;

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  await requireUserSession(event);
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  if (!isUuid(orgId)) throw createError({ statusCode: 400, message: "That community id is not valid." });
  const flag = process.env.FUND_LEDGER;
  if (flag !== "1") throw createError({ statusCode: 404, message: "Not found" });
  await requireAnyModule(event, orgId, ["payments", "expenses", "receivables"]);

  const org = { organization: { _eq: orgId } };
  const first = await readItemsBatch<string>({
    members: orgMembersSpec(orgId),
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["id", "name", "slug", "modules", "payment_setup", "timezone", "fiscal_year_start_month", "governing_law", "owners_see_finances"],
      limit: 1,
    },
    ...oversightSpecs(orgId),
    firstEntry: { collection: "ledger_entries", filter: org, fields: ["entry_date"], sort: ["entry_date"], limit: 1 },
  });
  const orgRow = (first.org?.[0] ?? null) as Record<string, any> | null;
  if (!ledgerScope(orgRow, flag).on) throw createError({ statusCode: 404, message: "Not found" });
  const today = localIsoDate(orgTimeZone(orgRow as never), new Date());
  const access = await booksAccessFrom(event, (first.members ?? []) as any[], first as any, today);
  if (!access.allowed) throw createError({ statusCode: 403, message: "Statements are for people who can see the books." });
  if (q.probe) return { on: true, manage: access.mayManage };

  const startMonth = Number(orgRow?.fiscal_year_start_month) || 1;
  const thisYear = fiscalYearOf(today, startMonth);
  const firstDate = (first.firstEntry?.[0]?.entry_date as string | undefined) ?? null;
  const firstYear = firstDate ? fiscalYearOf(firstDate, startMonth) : thisYear;
  const years = Array.from({ length: Math.max(1, thisYear - firstYear + 1) }, (_, i) => thisYear - i);
  const year = YEAR.test(String(q.year ?? "")) && years.includes(Number(q.year)) ? Number(q.year) : thisYear;
  const range = fiscalYearRange(year, startMonth);

  const data = await buildYearStatements(orgId, orgRow, year, range);
  return { ...data, years, startMonth };
});
