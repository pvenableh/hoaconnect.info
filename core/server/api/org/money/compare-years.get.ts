/**
 * GET /api/org/money/compare-years?orgId=&fund=&soFar=1 — each finished year's
 * budget beside what was spent, in all, by category and by vendor
 * (docs/spec-finance-dashboard.md §10; the figures: core/shared/reporting/compare-years.ts).
 * `soFar` adds the current year and cuts every year to its finished months.
 *
 * Who: whoever may open Finances, as Finances lets them in (utils/finances-viewer.ts).
 * A project's name goes only to who may open the project. Read-only.
 */
import { isUuid } from "#core/shared/uuid";
import { booksStartFrom, booksStartSpecs, FEED_ONLY, isBeforeStart } from "#core/shared/bank/past-rows";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { operatingFundOf } from "#core/shared/funds/balances";
import { RESIDENCY_UNIT_FIELDS } from "#core/shared/members/residency";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { buildCompareYears } from "#core/shared/reporting/compare-years";
import { startMonthFrom } from "#core/shared/reporting/finances";
import { coveredFeesOf, financeAllocations, financeRowSpecs } from "#core/server/utils/finance-rows";
import { memberNamesOf, requireFinancesModule, requireFinancesViewer } from "#core/server/utils/finances-viewer";
import { MONTH_TOTAL_FIELDS, typedMonthsFor } from "#core/server/utils/month-totals";
import { getProjectAccess } from "#core/server/utils/project-access";
import { projectPaymentsReady } from "#core/server/utils/project-payments";
import { pastYearsSpec, readStatementYears, statementYearsOf } from "#core/server/utils/statement-years";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  await requireUserSession(event);
  if (!isUuid(orgId)) throw createError({ statusCode: 400, message: orgId ? "That community id is not valid." : "orgId is required" });

  const own = { organization: { _eq: orgId } };
  const members = orgMembersSpec(orgId);
  const rowSpecs = financeRowSpecs(orgId);
  const read = await readItemsBatch<string>({
    members: { ...members, fields: [...members.fields!, "member_type", ...RESIDENCY_UNIT_FIELDS] },
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "timezone", "payments_test_mode", "fiscal_year_start_month", "owners_see_finances", "owners_see_vendors", "month_totals_on"], limit: 1 },
    funds: { collection: "finance_funds", filter: own, fields: ["id", "name", "kind", "status", "owner_visible", "opening_balance_date", "date_created"], sort: ["sort", "name"], limit: -1 },
    ...rowSpecs,
    expenses: { ...rowSpecs.expenses, fields: [...rowSpecs.expenses.fields, "project"] },
    budgets: { collection: "budgets", filter: own, fields: ["id", "fiscal_year", "fund", "state", "earlier_versions"], limit: -1 },
    budgetLines: { collection: "budget_lines", filter: own, fields: ["budget", "kind", "category", "amount", "months"], limit: -1 },
    bank: { collection: "bank_transactions", filter: { ...own, amount: { _lt: 0 }, ...FEED_ONLY }, fields: ["amount", "date", "pending", "removed_at", "match_kind"], limit: -1 },
    projects: { collection: "hoa_projects", filter: own, fields: ["id", "title", "member_visible"], limit: -1 },
    ...(projectPaymentsReady() ? { projectPayments: { collection: "project_payments", filter: { ...own, row: { _nnull: true } }, fields: ["row", "project", "amount"], limit: -1 } } : {}),
    ...booksStartSpecs(orgId),
    pastYears: pastYearsSpec(orgId),
    typedMonths: { collection: "month_totals", filter: { ...own, set_aside_at: { _null: true } }, fields: [...MONTH_TOTAL_FIELDS], limit: -1 },
  });

  const memberRows = (read.members ?? []) as any[];
  const org = (read.org?.[0] ?? null) as Record<string, any> | null;
  const viewer = await requireFinancesViewer(event, orgId, memberRows, org);
  const recordsExpenses = await requireFinancesModule(event, orgId, viewer, org);
  const gate = await orgGateOf(event, orgId);

  const funds = (read.funds ?? []) as any[];
  const operating = operatingFundOf(funds as never);
  const startMonth = startMonthFrom(org?.fiscal_year_start_month);
  const bookStart = booksStartFrom(read);
  const statementYears = statementYearsOf(read.pastYears, viewer, startMonth, bookStart);
  const past = statementYears.length ? await readStatementYears(orgId, statementYears, viewer, startMonth, operating, bookStart, { detail: true }) : null;
  const { allocations, requestTypes } = financeAllocations((read.allocations ?? []) as any[]);

  // Names of projects: everyone reads the ones shown to members; the rest only who works on projects.
  const projects = gateOn(gate, "projects") ? ((read.projects ?? []) as any[]) : [];
  const allProjects = viewer === "board" && projects.some((p) => p.member_visible !== true) && (await getProjectAccess(event, orgId)).elevated;

  const linesOf = new Map<string, any[]>();
  for (const l of (read.budgetLines ?? []) as any[]) linesOf.set(String(idOf(l.budget)), [...(linesOf.get(String(idOf(l.budget))) ?? []), l]);

  return buildCompareYears({
    viewer,
    allocations,
    mode: modeOfOrg(org as never, isStripeLiveMode()),
    requestTypes,
    expenses: (read.expenses ?? []) as any[],
    funds,
    startMonth,
    today: localIsoDate(orgTimeZone(org as never), new Date()),
    fund: q.fund ? String(q.fund) : null,
    soFar: String(q.soFar ?? "") === "1",
    budgets: ((read.budgets ?? []) as any[]).map((b) => ({ year: Number(b.fiscal_year), fund: idOf(b.fund), state: b.state ?? null, lines: linesOf.get(String(b.id)) ?? [], earlierVersions: b.earlier_versions })),
    ownersSeeVendors: org?.owners_see_vendors === true,
    memberNames: memberNamesOf(memberRows),
    bankRows: gateOn(gate, "bank_feed") ? ((read.bank ?? []) as any[]).filter((r) => !isBeforeStart(r, bookStart)) : null,
    booksStart: bookStart,
    pastYears: past?.years,
    spans: past?.spans,
    rows: past?.rows,
    typedMonths: typedMonthsFor(read.typedMonths ?? [], viewer),
    totalsOnly: !recordsExpenses,
    coveredFees: coveredFeesOf(read.transactions as any[], { operatingFundId: operating, timeZone: orgTimeZone(org as never) }),
    projects: projects.filter((p) => allProjects || p.member_visible === true).map((p) => ({ id: String(p.id), title: String(p.title ?? "Project") })),
    projectPayments: ((read.projectPayments ?? []) as any[]).map((p) => ({ row: idOf(p.row), project: idOf(p.project), amount: p.amount })),
  });
});
