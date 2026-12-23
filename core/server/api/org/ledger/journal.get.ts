/**
 * GET /api/org/ledger/journal?orgId=&period=YYYY-MM|&year=YYYY&full=1 — the journal file
 * (docs/spec-month-close.md §11; package Y.5): a CSV an accountant loads into QuickBooks Online or any
 * ledger. `full=1` carries every ledger field instead. The year's closing entry is left out of the
 * QuickBooks file (it closes its own books) and kept in the full one. For anyone who can see the books.
 * Behind FUND_LEDGER=1; 404 otherwise.
 */
import { isUuid } from "#core/shared/uuid";
import { booksAccessFrom, oversightSpecs } from "#core/server/utils/books-access";
import { loadJournal } from "#core/server/utils/ledger-export";
import { ledgerScope } from "#core/shared/ledger/books/scope";
import { fiscalYearRange } from "#core/shared/finance/reports";
import { lastDayOf } from "#core/shared/ledger/close/months";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { fullJournalCsv, qboJournalCsv, unbalanced } from "#core/shared/ledger/pack/journal";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  await requireUserSession(event);
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  if (!isUuid(orgId)) throw createError({ statusCode: 400, message: "That community id is not valid." });
  const flag = process.env.FUND_LEDGER;
  if (flag !== "1") throw createError({ statusCode: 404, message: "Not found" });
  await requireAnyModule(event, orgId, ["payments", "expenses", "receivables"]);
  const first = await readItemsBatch<string>({
    members: orgMembersSpec(orgId),
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "slug", "modules", "payment_setup", "timezone", "fiscal_year_start_month"], limit: 1 },
    ...oversightSpecs(orgId),
  });
  const orgRow = (first.org?.[0] ?? null) as Record<string, any> | null;
  if (!ledgerScope(orgRow, flag).on) throw createError({ statusCode: 404, message: "Not found" });
  const today = localIsoDate(orgTimeZone(orgRow as never), new Date());
  const access = await booksAccessFrom(event, (first.members ?? []) as any[], first as any, today);
  if (!access.allowed) throw createError({ statusCode: 403, message: "The journal file is for people who can see the books." });

  const full = q.full === "1" || q.full === "true";
  let range: { from: string; to: string };
  let name: string;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(q.period ?? ""))) {
    const p = String(q.period);
    range = { from: `${p}-01`, to: lastDayOf(p) };
    name = `journal-${p}${full ? "-full" : ""}.csv`;
  } else if (/^\d{4}$/.test(String(q.year ?? ""))) {
    const r = fiscalYearRange(Number(q.year), Number(orgRow?.fiscal_year_start_month) || 1);
    range = { from: r.start, to: r.end };
    name = `journal-${q.year}${full ? "-full" : ""}.csv`;
  } else {
    throw createError({ statusCode: 400, message: "Say which month (period=YYYY-MM) or year (year=YYYY)." });
  }
  const j = await loadJournal(orgId, range);
  const lines = full ? j.lines : j.lines.filter((l) => !j.closing.has(l.entry));
  const bad = unbalanced(lines);
  if (bad.length) throw createError({ statusCode: 409, message: "Some entries in this range do not balance, so no file was made. The books check says which." });
  setHeader(event, "content-type", "text/csv; charset=utf-8");
  setHeader(event, "content-disposition", `attachment; filename="${name}"`);
  return (full ? fullJournalCsv : qboJournalCsv)({ lines, fundNames: j.fundNames, labels: j.labels, numbering: j.lines });
});
