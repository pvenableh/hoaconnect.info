/**
 * GET /api/org/money/summary?orgId= — the Money hub's numbers for this month
 * in the community's time zone (docs/spec-payments-exact.md §6): collected
 * this month, billed, collection rate, outstanding by fund. Each figure comes
 * with the ids of the rows it is made of, and `lines` describes the allocation
 * rows behind Collected so the screen can open them. Admins and every board
 * seat (money:read), and the payments module.
 *
 * One Directus request (readItemsBatch): the memberships (who may read), the
 * community (time zone, Stripe mode), its funds, the allocation rows and the
 * charges near this month. The window is a day wider than the month on each
 * side, because the zone is only known once the community has been read;
 * summariseMoney (core/shared/money/summary.ts) cuts the exact month.
 */
import { activityOf, collectedWindowStart, figureRows, summariseMoney } from "#core/shared/money/summary";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { delinquencyAging, entriesSinceFundOpenings, incomeEntriesFromAllocations, pastDueOf } from "#core/shared/reporting/ledger";
import { operatingFundOf } from "#core/shared/funds/balances";
import { cents } from "#core/shared/money/charge-corrections";
import { fiscalYearOf, fiscalYearRange } from "#core/shared/finance/reports";
import { openingLineFrom, openingLineSpecs } from "#core/server/utils/opening";
import { readBatchWithLead } from "#core/server/utils/quickbooks";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) await requireMoneyRead(event); // 401, then 400
  await requireUserSession(event);

  // `?year=` (or `?year=current`): Reports' income for a fiscal year (spec-payments-desk §5.6).
  const yearParam = String(getQuery(event).year ?? "");
  if (yearParam) return yearIncome(event, orgId, yearParam);

  // A day either side of this month in any zone: the zone itself is read in this same batch.
  const nowUtc = new Date();
  const first = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), 1 - 2));
  const last = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth() + 1, 2));
  // Twelve months of arrivals feed `months` (Home's Collected tile); the zone is a day off at most, summariseMoney cuts exactly.
  const windowFrom = collectedWindowStart(nowUtc.toISOString().slice(0, 10), 13) /* one month spare for the zone */;
  const window = { _between: [first.toISOString().slice(0, 10), last.toISOString().slice(0, 10)] };

  const { read, lead } = await readBatchWithLead(readItemsBatch, {
    members: orgMembersSpec(orgId),
    // The opening under review (docs/spec-payments-desk.md §21.6).
    ...openingLineSpecs(orgId),
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["id", "timezone", "payments_test_mode"],
      limit: 1,
    },
    funds: { collection: "finance_funds", filter: { organization: { _eq: orgId } }, fields: ["id", "name", "kind"], limit: -1 },
    allocations: {
      collection: "payment_allocations",
      filter: {
        organization: { _eq: orgId },
        kind: { _in: ["payment", "credit_applied", "refund"] },
        _or: [{ date: { _between: [windowFrom, window._between[1]] } }, { payment_request: { due_date: window } }],
      },
      fields: ["id", "kind", "amount", "date", "payment_request", "transaction.status", "transaction.livemode", "transaction.method"],
      limit: -1,
    },
    // The feed: payment transactions, not paid charges. Filtered by mode below, once the community's mode is known.
    transactions: {
      collection: "payment_transactions",
      filter: { organization: { _eq: orgId }, status: { _in: ["succeeded", "refunded", "pending", "failed"] } },
      fields: ["id", "status", "amount", "date_created", "received_on", "member.first_name", "member.last_name", "payment_request.title", "livemode", "unidentified"],
      sort: ["-date_created"],
      limit: 40,
    },
    charges: {
      collection: "payment_requests",
      filter: {
        organization: { _eq: orgId },
        _or: [{ due_date: window }, { status: { _nin: ["paid", "canceled"] } }],
      },
      fields: ["id", "title", "status", "source", "due_date", "amount", "amount_paid", "amount_remaining", "fund", "member.id", "member.first_name", "member.last_name", "unit.unit_number"],
      limit: -1,
    },
  }, orgId);
  await requireMoneyReadFrom(event, read.members, seatsOfMembers(read.members, orgId));
  await requireModule(event, orgId, "payments");

  const org = (read.org?.[0] ?? null) as { timezone?: string | null; payments_test_mode?: boolean | null } | null;
  const today = localIsoDate(orgTimeZone(org), new Date());
  const allocations = numericMoney(read.allocations, ["amount"]).map((a: any) => ({ ...a, payment_request: idOf(a.payment_request) }));
  const mode = modeOfOrg(org, isStripeLiveMode());
  const charges = numericMoney(read.charges, ["amount", "amount_paid", "amount_remaining"]).map((c: any) => ({ ...c, fund: idOf(c.fund) }));
  const summary = summariseMoney({
    today,
    allocations,
    charges,
    funds: read.funds,
    mode,
    leads: lead,
  });

  // What each figure's rows say, so the screen opens them without the Charges tab's page limit.
  const { lines, chargeRows } = figureRows(summary, allocations, charges);

  // While the line is not zero the hub shows it (§21.6); never while QuickBooks leads (D-79).
  const line = openingLineFrom(read as any, { lead });
  const opening = line ? { startDate: line.startDate, underReviewCents: line.underReviewCents, adjustedSince: line.adjustedSince } : null;
  // Aging and past due over the same open charges as `outstanding`, by the community's day (B.2 O4-O6).
  const aged = delinquencyAging(charges as any[], today, () => ({ id: "all", name: "all" }), { leads: lead }).totals;
  const late = pastDueOf(charges as any[], today, undefined, { leads: lead });
  const aging = { ...aged, pastDue: late.total, pastDueCount: late.count };
  return { ...summary, aging, lines, chargeRows, opening, activity: activityOf(numericMoney(read.transactions ?? [], ["amount"]), mode) };
});

/**
 * A fiscal year's income: `incomeEntriesFromAllocations`, the same entries Finances and the
 * Financials report read, cut at each fund's opening date (B.1 Q2).
 * `booksStart` cuts a year that spans the community's start date; a year that
 * ends before it has no figures (D-77).
 */
async function yearIncome(event: any, orgId: string, asked: string) {
  if (asked !== "current" && !/^\d{4}$/.test(asked)) throw createError({ statusCode: 400, message: "year must be a year." });
  const read = await readItemsBatch({
    members: orgMembersSpec(orgId),
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["id", "timezone", "payments_test_mode", "fiscal_year_start_month", "books_start_date"],
      limit: 1,
    },
  });
  await requireMoneyReadFrom(event, read.members ?? [], seatsOfMembers(read.members ?? [], orgId));
  await requireModule(event, orgId, "payments");

  const org = (read.org?.[0] ?? {}) as Record<string, any>;
  const today = localIsoDate(orgTimeZone(org), new Date());
  const startMonth = Number(org.fiscal_year_start_month) || 1;
  const current = fiscalYearOf(today, startMonth);
  const year = asked === "current" ? current : Number(asked);
  const range = fiscalYearRange(year, startMonth);
  const booksStart = org.books_start_date ? String(org.books_start_date).slice(0, 10) : null;
  const beforeStart = !!booksStart && range.end < booksStart;
  const from = booksStart && booksStart > range.start ? booksStart : range.start;

  let income = 0;
  if (!beforeStart) {
    const { allocations, funds: funds0 } = await readItemsBatch({
      allocations: {
        collection: "payment_allocations",
        filter: {
          organization: { _eq: orgId },
          kind: { _in: ["payment", "credit", "refund"] },
          date: { _between: [from, range.end] },
        },
        fields: ["id", "kind", "amount", "date", "fund", "payment_request", "transaction.status", "transaction.livemode", "transaction.method"],
        limit: -1,
      },
      funds: { collection: "finance_funds", filter: { organization: { _eq: orgId } }, fields: ["id", "kind", "opening_balance_date"], limit: -1 },
    });
    const rows = numericMoney(allocations, ["amount"]).map((a: any) => ({ ...a, payment_request: idOf(a.payment_request), fund: idOf(a.fund) }));
    const funds = (funds0 ?? []) as any[];
    const entries = entriesSinceFundOpenings(incomeEntriesFromAllocations(rows as any, new Map(), modeOfOrg(org, isStripeLiveMode())), funds as any, operatingFundOf(funds as never));
    income = entries.reduce((sum, e) => (e.date.slice(0, 10) >= from && e.date.slice(0, 10) <= range.end ? sum + cents(e.amount) : sum), 0) / 100;
  }
  return { year, current, start: from, end: range.end, booksStart, beforeStart, income };
}
