/**
 * GET /api/org/money/finances?orgId=&year=&fund=&category=&month= — the
 * Finances page's answer (docs/plan-finance-dashboard.md §2–§4,
 * docs/spec-finance-dashboard.md §2): money in and out by category and month,
 * by vendor, income by type, this year and last, and the budget for the period.
 * `category` (or `vendor`, a By-vendor row's name) adds its expense lines for the period.
 *
 * Who: a board seat, an admin or a manager with the bookkeeper grant get the
 * board answer. An owner (or an owner's representative) gets the owner answer
 * (core/shared/reporting/finances.ts), 403 when the community turned
 * `owners_see_finances` off. Tenants and managers without the grant: 403.
 * Then the expenses module, or a community that types its months (404 when neither).
 *
 * Shared past years (docs/plan-finance-dashboard.md §5) come in as `pastYearFigures` entries: figures only, no row, payer or vendor. Their bank rows are read, in a second request, only when a year is shared.
 *
 * One Directus request (readItemsBatch): memberships, the community, funds,
 * allocations (with the charge's type nested), paid expenses (with the
 * directory vendor nested), counted online payments (their covered fees are
 * spending, docs/spec-payout-clarity.md §6), the year's budgets and lines, and open money-out
 * bank rows and the bank accounts' stored balances. Read-only; the page writes nothing.
 */
import { isUuid } from "#core/shared/uuid";
import { buildFinances, startMonthFrom } from "#core/shared/reporting/finances";
import { FEED_ONLY, booksStartFrom, booksStartSpecs, isBeforeStart } from "#core/shared/bank/past-rows";
import { coveredFeesOf, financeAllocations, financeRowSpecs } from "#core/server/utils/finance-rows";
import { mayTypeMonths, memberNamesOf, requireFinancesModule, requireFinancesViewer } from "#core/server/utils/finances-viewer";
import { MONTH_TOTAL_FIELDS, typedMonthsFor } from "#core/server/utils/month-totals";
import { fiscalYearOf } from "#core/shared/finance/reports";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { RESIDENCY_UNIT_FIELDS } from "#core/shared/members/residency";
import { operatingFundOf } from "#core/shared/funds/balances";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { pastYearFigures } from "#core/shared/bank/past-year-figures";
import { capabilitiesFor } from "#core/shared/permissions";
import { moneyPosition } from "#core/shared/reporting/position";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

const YEAR = /^\d{4}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  await requireUserSession(event);
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  if (!isUuid(orgId)) throw createError({ statusCode: 400, message: "That community id is not valid." });
  const yearArg = YEAR.test(String(q.year ?? "")) ? Number(q.year) : null;
  const monthArg = MONTH.test(String(q.month ?? "")) ? String(q.month) : null;
  const fundArg = q.fund ? String(q.fund) : null;
  const categoryArg = q.category ? String(q.category) : null;
  const vendorArg = q.vendor ? String(q.vendor).slice(0, 200) : null;

  // The fiscal year is only known once the community is read: without `year`, read the budgets of every year `today` may fall in.
  const nowYear = new Date().getUTCFullYear();
  // The year before too: late on New Year's Eve it is already next year in UTC.
  const budgetYears = yearArg ? [yearArg] : [nowYear - 1, nowYear, nowYear + 1];
  const members = orgMembersSpec(orgId);
  const read = await readItemsBatch<string>({
    members: { ...members, fields: [...members.fields!, "member_type", ...RESIDENCY_UNIT_FIELDS] },
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["id", "timezone", "payments_test_mode", "fiscal_year_start_month", "owners_see_finances", "owners_see_vendors", "quickbooks_leads", "month_totals_on"],
      limit: 1,
    },
    funds: {
      collection: "finance_funds",
      filter: { organization: { _eq: orgId } },
      fields: ["id", "name", "kind", "status", "owner_visible", "opening_balance", "opening_balance_date", "date_created"],
      limit: -1,
    },
    ...financeRowSpecs(orgId),
    // The four-number line (B.3), board only: every allocation kind (the Funds page's read, so cash matches it), the unpaid bills, done transfers and the open charges.
    allocations: { ...financeRowSpecs(orgId).allocations, filter: { organization: { _eq: orgId } } },
    bills: { collection: "payment_expenses", filter: { organization: { _eq: orgId }, status: { _in: ["submitted", "approved"] } }, fields: ["id", "status", "amount", "fund"], limit: -1 },
    transfers: { collection: "fund_transfers", filter: { organization: { _eq: orgId }, status: { _eq: "done" } }, fields: ["from_fund", "to_fund", "amount", "status", "date", "kind"], limit: -1 },
    openCharges: {
      collection: "payment_requests",
      filter: { organization: { _eq: orgId }, status: { _nin: ["paid", "canceled"] } },
      fields: ["id", "status", "source", "amount", "amount_paid", "amount_remaining", "fund"],
      limit: -1,
    },
    budgets: {
      collection: "budgets",
      filter: { organization: { _eq: orgId }, fiscal_year: { _in: budgetYears } },
      fields: ["id", "fiscal_year", "fund", "state"],
      limit: -1,
    },
    budgetLines: {
      collection: "budget_lines",
      filter: { organization: { _eq: orgId }, budget: { fiscal_year: { _in: budgetYears } } },
      fields: ["budget", "kind", "category", "amount", "months"],
      limit: -1,
    },
    bank: {
      collection: "bank_transactions",
      // Feed rows only, and (below) none before the books' start: a past year's untagged money is Past Years' (spec-past-books §3).
      filter: { organization: { _eq: orgId }, amount: { _lt: 0 }, ...FEED_ONLY },
      fields: ["amount", "date", "pending", "removed_at", "match_kind"],
      limit: -1,
    },
    // Stored balances of the bank accounts (what the Bank accounts screen reads); used only when the viewer may see them and the bank feed is on.
    bankAccounts: { collection: "bank_accounts", filter: { organization: { _eq: orgId } }, fields: ["id", "status", "balance_current"], limit: -1 },
    // Every name a vendor goes by, its old ones included: an owner's copy of a title never holds one while vendors are hidden.
    vendors: { collection: "hoa_vendors", filter: { organization: { _eq: orgId } }, fields: ["company", "name"], limit: -1 },
    vendorNames: { collection: "payment_names", filter: { organization: { _eq: orgId }, vendor: { _nnull: true } }, fields: ["name"], limit: -1 },
    ...booksStartSpecs(orgId),
    // Past years the board closed and shared with owners (plan §5): the only ones Finances ever shows, to anyone.
    pastYears: {
      collection: "past_years",
      filter: { organization: { _eq: orgId }, source: { _eq: "statements" }, state: { _eq: "closed" }, shared_at: { _nnull: true }, unshared_at: { _null: true } },
      fields: ["year"],
      limit: -1,
    },
    // Months the board typed and has not set aside (spec §6): they supply their whole year.
    typedMonths: { collection: "month_totals", filter: { organization: { _eq: orgId }, set_aside_at: { _null: true } }, fields: [...MONTH_TOTAL_FIELDS], limit: -1 },
  });

  // Who is asking: the board answer, the owner answer, or nothing.
  const memberRows = (read.members ?? []) as any[];
  const org = (read.org?.[0] ?? null) as Record<string, any> | null;
  const viewer = await requireFinancesViewer(event, orgId, memberRows, org);
  const recordsExpenses = await requireFinancesModule(event, orgId, viewer, org);

  const today = localIsoDate(orgTimeZone(org as never), new Date());
  const year = yearArg ?? fiscalYearOf(today, Number(org?.fiscal_year_start_month) || 1);

  const funds = (read.funds ?? []) as any[];
  if (fundArg && !funds.some((f) => f.id === fundArg && (viewer === "board" || f.owner_visible))) {
    throw createError({ statusCode: 404, message: "No such fund." });
  }

  // The row set cash needs is wider than the report's (it also holds credit applied); the report keeps its three kinds.
  const { allocations, requestTypes } = financeAllocations(((read.allocations ?? []) as any[]).filter((a) => ["payment", "credit", "refund"].includes(a.kind)));

  const linesByBudget = new Map<string, any[]>();
  for (const l of (read.budgetLines ?? []) as any[]) {
    const b = idOf(l.budget);
    if (b) linesByBudget.set(b, [...(linesByBudget.get(b) ?? []), l]);
  }
  const budgets = ((read.budgets ?? []) as any[])
    .filter((b) => Number(b.fiscal_year) === year)
    .map((b) => ({ id: b.id, fund: idOf(b.fund), state: b.state, lines: linesByBudget.get(b.id) ?? [] }));

  const memberNames = memberNamesOf(memberRows);

  // The "no category yet" line needs the bank feed; without it the line is absent.
  const gate = await orgGateOf(event, orgId);
  const bankOn = gateOn(gate, "bank_feed");

  const bookStart = booksStartFrom(read);
  const sharedYears = ((read.pastYears ?? []) as any[]).map((y) => Number(y.year)).filter(Number.isInteger);
  const pastYears = sharedYears.length
    ? await sharedPastYears(orgId, sharedYears, startMonthFrom(org?.fiscal_year_start_month), operatingFundOf(funds as never), bookStart)
    : [];
  const mode = modeOfOrg(org as never, isStripeLiveMode());
  const coveredFees = coveredFeesOf(read.transactions as any[], { operatingFundId: operatingFundOf(funds as never), timeZone: orgTimeZone(org as never) });
  const answer = buildFinances({
    viewer,
    allocations,
    mode,
    requestTypes,
    expenses: (read.expenses ?? []) as any[],
    funds,
    startMonth: org?.fiscal_year_start_month,
    today,
    year,
    fund: fundArg,
    month: monthArg,
    category: categoryArg,
    vendor: vendorArg,
    budgets,
    ownersSeeVendors: org?.owners_see_vendors === true,
    memberNames,
    vendorNames: [...(read.vendors ?? []).flatMap((v: any) => [v.company, v.name]), ...(read.vendorNames ?? []).map((n: any) => n.name)].filter(Boolean),
    bankRows: bankOn ? ((read.bank ?? []) as any[]).filter((r) => !isBeforeStart(r, bookStart)) : null,
    quickbooksLeads: org?.quickbooks_leads === true,
    pastYears,
    typedMonths: typedMonthsFor(read.typedMonths ?? [], viewer),
    totalsOnly: !recordsExpenses,
    coveredFees,
  });
  // Spec §2: a period that ends before the books start says when they start (4.11).
  // Where things stand today, whatever year, fund or month is picked: the board's alone (owners see no cash or bills).
  const position =
    viewer === "board"
      ? moneyPosition({
          bankCash: await bankCashOf(event, orgId, memberRows, read.bankAccounts, bankOn),
          today,
          funds,
          allocations: (read.allocations ?? []) as any[],
          expenses: [...((read.expenses ?? []) as any[]), ...((read.bills ?? []) as any[])],
          transfers: (read.transfers ?? []) as any[],
          coveredFees,
          charges: numericMoney((read.openCharges ?? []) as any[], ["amount", "amount_paid", "amount_remaining"]).map((c: any) => ({ ...c, fund: idOf(c.fund) })),
          mode,
          leads: org?.quickbooks_leads === true,
        })
      : null;
  return { ...answer, position, canTypeMonths: await mayTypeMonths(event, orgId, memberRows), booksStart: bookStart, beforeStart: !!bookStart && !answer.pastYears.includes(answer.year) && !answer.typedMonths && answer.period.end < bookStart };
});

/**
 * Cash at the bank: the connected accounts' stored balances summed, only for who may read the bank feed
 * (an admin or `money:read`, as the Bank accounts screen gates) and with the feed module on. Statements,
 * hidden and disconnected accounts and accounts with no balance yet are left out. Null when nothing counts.
 */
async function bankCashOf(event: any, orgId: string, members: any[], accounts: any[] | undefined, bankOn: boolean): Promise<number | null> {
  if (!bankOn) return null;
  const hats = await orgHatsFrom(event, members, seatsOfMembers(members, orgId));
  if (!hats.isAdmin && !capabilitiesFor(hats.offices).includes("money:read")) return null;
  const counted = (accounts ?? []).filter((a) => (a.status ?? "active") === "active" && a.balance_current != null && a.balance_current !== "" && Number.isFinite(Number(a.balance_current)));
  return counted.length ? counted.reduce((s, a) => s + Math.round(Number(a.balance_current) * 100), 0) / 100 : null;
}

/** The labelled bank rows of the shared years, as the worksheet reads them, and each year's entries. */
async function sharedPastYears(orgId: string, years: number[], startMonth: number, operatingFundId: string | null, bookStart: string | null) {
  const org = { organization: { _eq: orgId } };
  const past = bookStart ? { _or: [{ source: { _eq: "upload" } }, { date: { _lt: bookStart } }] } : { source: { _eq: "upload" } };
  const data = (await readItemsBatch({
    rows: {
      collection: "bank_transactions",
      fields: ["id", "date", "amount", "account"],
      filter: { _and: [org, { removed_at: { _null: true } }, { pending: { _eq: false } }, past] },
      limit: -1,
    },
    lines: { collection: "bank_row_lines", fields: ["row", "amount", "kind", "unit", "fund", "category", "for_months", "confirmed_by"], filter: org, limit: -1 },
  })) as Record<string, any[]>;
  const lines = new Map<string, any[]>();
  for (const l of data.lines ?? []) lines.set(String(idOf(l.row)), [...(lines.get(String(idOf(l.row))) ?? []), l]);
  const rows = (data.rows ?? []).map((r) => ({
    id: String(r.id),
    date: String(r.date).slice(0, 10),
    cents: Math.round(Number(r.amount) * 100),
    name: "",
    accountId: idOf(r.account),
    lines: (lines.get(String(r.id)) ?? []).map((l) => ({
      cents: Math.round(Number(l.amount) * 100),
      kind: String(l.kind),
      unitId: idOf(l.unit),
      fundId: idOf(l.fund),
      category: l.category ?? null,
      forMonths: Array.isArray(l.for_months) ? l.for_months : null,
      confirmed: !!idOf(l.confirmed_by),
    })),
  }));
  return years.map((year) => ({ year, entries: pastYearFigures({ year, startMonth, rows, operatingFundId }) }));
}
