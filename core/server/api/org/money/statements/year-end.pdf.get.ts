/**
 * GET /api/org/money/statements/year-end.pdf?orgId=&year=[&payer=] — a past
 * year's statement, drawn on the server (docs/spec-payments-owner.md §5.4):
 * the year's lines, a table per fund, and what was paid in the year. The same
 * read and the same lines as My account.
 */
import { paidSummary, statementOfAccount } from "#core/shared/money/my-account";
import { buildYearEndDoc } from "#core/shared/reporting/statement-pdf";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { documentBrand } from "#core/server/utils/document-brand";
import { accountOf, kindsOf, readAccount } from "#core/server/utils/my-account";
import { payBlockFor, renderMoneyPdf, sendPdf } from "#core/server/utils/money-pdf";
import { statementPayLink } from "#core/server/utils/statement-pay-link";

export default defineEventHandler(async (event) => {
  await requireAuthenticatedUser(event);
  const q = getQuery(event);
  const orgId = String(q.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");
  if (!memberId) throw createError({ statusCode: 403, message: "Members of this community only." });

  const today = todayDay();
  const year = Number(queryText(q.year));
  if (!Number.isInteger(year) || year < 2000 || year >= Number(today.slice(0, 4))) {
    throw createError({ statusCode: 400, message: "year must be a past year." });
  }

  const payer = queryId(q.payer, "payer");
  const data = await readAccount(orgId, String(memberId), payer);
  const start = data.org.booksStart;
  if (start && year < Number(start.slice(0, 4))) {
    throw createError({ statusCode: 422, message: `Your account in HOA Connect starts ${formatCalendarDay(start.slice(0, 10))}.` });
  }
  const account = accountOf(data, { year }, today);
  const statement = statementOfAccount(account);
  const fdate = (d?: string | null) => formatCalendarDay(d ?? null);
  const doc = buildYearEndDoc({
    orgName: data.org.name,
    subject: data.subject,
    statement,
    fundNames: data.fundNames,
    currency: (v) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0),
    fdate,
    periodLabel: `${fdate(account.from)} – ${fdate(account.to)}`,
    to: account.to,
    generatedAt: new Date().toISOString(),
    testMode: data.org.testMode,
    year,
    paid: paidSummary(statement.lines, kindsOf(data)),
  });
  // Only while something is still owed, and only on the caller's own household (spec-pay-link §8.2).
  if (!payer || payer === memberId) {
    const link = await statementPayLink(orgId, String(memberId), account.balance?.leftCents ?? 0);
    if (link) doc.payBlock = payBlockFor(link, { testMode: data.org.testMode });
  }
  return sendPdf(event, await renderMoneyPdf(doc, await documentBrand(data.orgRow)), doc.filename);
});
