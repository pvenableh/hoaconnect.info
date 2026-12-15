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
 * Then the expenses module (404 when off).
 *
 * One Directus request (readItemsBatch): memberships, the community, funds,
 * allocations (with the charge's type nested), paid expenses (with the
 * directory vendor nested), the year's budgets and lines, and open money-out
 * bank rows. Read-only; the page writes nothing.
 */
import { buildFinances, type FinancesViewer } from "#core/shared/reporting/finances";
import { FEED_ONLY, booksStartFrom, booksStartSpecs, isBeforeStart } from "#core/shared/bank/past-rows";
import { financeAllocations, financeRowSpecs } from "#core/server/utils/finance-rows";
import { fiscalYearOf } from "#core/shared/finance/reports";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { RESIDENCY_UNIT_FIELDS, standingFor } from "#core/shared/members/residency";
import { capabilitiesFor } from "#core/shared/permissions";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

const YEAR = /^\d{4}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  await requireUserSession(event);
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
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
      fields: ["id", "timezone", "fiscal_year_start_month", "owners_see_finances", "owners_see_vendors", "quickbooks_leads"],
      limit: 1,
    },
    funds: {
      collection: "finance_funds",
      filter: { organization: { _eq: orgId } },
      fields: ["id", "name", "kind", "status", "owner_visible", "opening_balance_date", "date_created"],
      limit: -1,
    },
    ...financeRowSpecs(orgId),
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
    // Every name a vendor goes by, its old ones included: an owner's copy of a title never holds one while vendors are hidden.
    vendors: { collection: "hoa_vendors", filter: { organization: { _eq: orgId } }, fields: ["company", "name"], limit: -1 },
    vendorNames: { collection: "payment_names", filter: { organization: { _eq: orgId }, vendor: { _nnull: true } }, fields: ["name"], limit: -1 },
    ...booksStartSpecs(orgId),
  });

  // Who is asking: the board answer, the owner answer, or nothing.
  const memberRows = (read.members ?? []) as any[];
  const hats = await orgHatsFrom(event, memberRows, seatsOfMembers(memberRows, orgId));
  const org = (read.org?.[0] ?? null) as Record<string, any> | null;
  let viewer: FinancesViewer;
  if (hats.isAdmin || capabilitiesFor(hats.offices).includes("money:read") || hats.managerGrants?.bookkeeper === true) {
    viewer = "board";
  } else {
    const own = memberRows.filter((m) => m.status === "active" && String(idOf(m.user) ?? "") === hats.userId);
    const isOwner = !hats.managerGrants && own.some((m) => standingFor(m) === "owner");
    if (!isOwner) throw createError({ statusCode: 403, message: "Finances are for owners and the board." });
    if (org?.owners_see_finances === false) throw createError({ statusCode: 403, message: "This community shows Finances to the board only." });
    viewer = "owner";
  }
  await requireModule(event, orgId, "expenses");

  const today = localIsoDate(orgTimeZone(org as never), new Date());
  const year = yearArg ?? fiscalYearOf(today, Number(org?.fiscal_year_start_month) || 1);

  const funds = (read.funds ?? []) as any[];
  if (fundArg && !funds.some((f) => f.id === fundArg && (viewer === "board" || f.owner_visible))) {
    throw createError({ statusCode: 404, message: "No such fund." });
  }

  const { allocations, requestTypes } = financeAllocations((read.allocations ?? []) as any[]);

  const linesByBudget = new Map<string, any[]>();
  for (const l of (read.budgetLines ?? []) as any[]) {
    const b = idOf(l.budget);
    if (b) linesByBudget.set(b, [...(linesByBudget.get(b) ?? []), l]);
  }
  const budgets = ((read.budgets ?? []) as any[])
    .filter((b) => Number(b.fiscal_year) === year)
    .map((b) => ({ id: b.id, fund: idOf(b.fund), state: b.state, lines: linesByBudget.get(b.id) ?? [] }));

  const memberNames = new Set(
    memberRows
      .map((m) => [m.first_name, m.last_name].filter(Boolean).join(" ").trim().toLowerCase().replace(/\s+/g, " "))
      .filter(Boolean)
  );

  // The "no category yet" line needs the bank feed; without it the line is absent.
  const gate = await orgGateOf(event, orgId);
  const bankOn = moduleOn(gate?.modules, "bank_feed");

  const bookStart = booksStartFrom(read);
  const answer = buildFinances({
    viewer,
    allocations,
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
  });
  // Spec §2: a period that ends before the books start says when they start (4.11).
  return { ...answer, booksStart: bookStart, beforeStart: !!bookStart && answer.period.end < bookStart };
});
