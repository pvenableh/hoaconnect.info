/**
 * The budget routes' shared read, who may do what, and the answer's shape
 * (docs/plan-finance-dashboard.md §4, §5a).
 *
 *   write  an admin or the Treasurer office (money:bill)
 *   read   also every board seat (money:read) and a manager with the
 *          `bookkeeper` grant; a draft is theirs only
 *   owner  adopted budgets of owner-visible funds, unless the community turned
 *          `owners_see_finances` off
 *
 * Then each route asks for the expenses module, or Financial reports: a Records community that types its
 * months (docs/spec-finance-dashboard.md §6.3) budgets too. A budget is a plan, not a
 * charge or a payment, so a community whose books QuickBooks leads keeps it.
 *
 * `budgets` and `budget_lines` have no Directus policy: every read and write is
 * a route on the app token, and every read here carries the org filter.
 */
import type { H3Event } from "h3";
import { capabilitiesFor } from "#core/shared/permissions";
import { RESIDENCY_UNIT_FIELDS, standingFor } from "#core/shared/members/residency";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { fiscalYearOf } from "#core/shared/finance/reports";
import { gateOn } from "#core/server/utils/addons";
import { operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { fiscalYearLabel, startMonthFrom } from "#core/shared/reporting/finances";
import { normalizeBudgetLines, type BudgetLine } from "#core/shared/finance/budget";
import { budgetVersions, type BudgetVersion } from "#core/shared/finance/budget-versions";
import { FUND_FIELDS } from "./funds";
import { ORG_GATE_KEY, rememberOrgGate } from "./addons";
import { orgHatsFrom } from "./money-access";
import { orgMembersSpec, seatsOfMembers } from "./money-approvals";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export const BUDGET_ORG_FIELDS = ["id", "name", "modules", "feature_locks", "active_addons", "is_demo", "timezone", "payments_test_mode", "fiscal_year_start_month", "owners_see_finances", "owners_see_vendors"] as const;

export type BudgetViewer = "writer" | "board" | "owner";

export interface BudgetContext {
  orgId: string;
  userId: string;
  viewer: BudgetViewer;
  org: Record<string, any> | null;
  startMonth: number;
  today: string;
  currentYear: number;
  funds: any[];
  operatingId: string | null;
  /** Every budget of the community, every year. */
  budgets: any[];
  lines: any[];
  read: Record<string, any[]>;
}

/** One batch: memberships, the community, funds, budgets and lines, plus `extra`; then who is asking. The module check is the route's. */
export async function readBudgetContext(event: H3Event, orgId: string, extra: Record<string, any> = {}): Promise<BudgetContext> {
  const members = orgMembersSpec(orgId);
  const org = { organization: { _eq: orgId } };
  const read = (await readItemsBatch({
    members: { ...members, fields: [...members.fields!, "member_type", ...RESIDENCY_UNIT_FIELDS] },
    [ORG_GATE_KEY]: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: [...BUDGET_ORG_FIELDS], limit: 1 },
    funds: { collection: "finance_funds", filter: org, fields: [...FUND_FIELDS], sort: ["sort", "name"], limit: -1 },
    budgets: {
      collection: "budgets",
      filter: org,
      fields: ["id", "fiscal_year", "fund", "state", "adopted_on", "started_from", "earlier_versions", "date_updated", "document.id", "document.title", "document.file", "document.status", "document.audience"],
      limit: -1,
    },
    budgetLines: { collection: "budget_lines", filter: org, fields: ["id", "budget", "kind", "category", "amount", "months"], limit: -1 },
    ...extra,
  } as any)) as Record<string, any[]>;

  const row = rememberOrgGate(event, orgId, read) as Record<string, any> | null;
  const memberRows = (read.members ?? []) as any[];
  const hats = await orgHatsFrom(event, memberRows, seatsOfMembers(memberRows, orgId));
  const caps = capabilitiesFor(hats.offices);
  let viewer: BudgetViewer;
  if (hats.isAdmin || caps.includes("money:bill")) viewer = "writer";
  else if (caps.includes("money:read") || hats.managerGrants?.bookkeeper === true) viewer = "board";
  else {
    const own = memberRows.filter((m) => m.status === "active" && String(idOf(m.user) ?? "") === hats.userId);
    if (hats.managerGrants || !own.some((m) => standingFor(m) === "owner")) {
      throw createError({ statusCode: 403, message: "The budget is for owners and the board." });
    }
    if (row?.owners_see_finances === false) throw createError({ statusCode: 403, message: "This community shows its budget to the board only." });
    viewer = "owner";
  }

  const startMonth = startMonthFrom(row?.fiscal_year_start_month);
  const today = localIsoDate(orgTimeZone(row as never), new Date());
  const funds = (read.funds ?? []) as any[];
  return {
    orgId,
    userId: hats.userId,
    viewer,
    org: row,
    startMonth,
    today,
    currentYear: fiscalYearOf(today, startMonth),
    funds,
    operatingId: operatingFundOf(funds as FundRow[]),
    budgets: (read.budgets ?? []) as any[],
    lines: (read.budgetLines ?? []) as any[],
    read,
  };
}

export function requireBudgetWriter(ctx: BudgetContext): void {
  if (ctx.viewer !== "writer") throw createError({ statusCode: 403, message: "Only an admin or the Treasurer can change the budget." });
}

/** The community's budget by id; 404 for another community's. */
export function budgetById(ctx: BudgetContext, id: string): any {
  const budget = ctx.budgets.find((b) => String(b.id) === id);
  if (!budget) throw createError({ statusCode: 404, message: "Budget not found." });
  return budget;
}

/** A budget's fund id: a budget with no fund is Operating's. */
export const budgetFundId = (ctx: BudgetContext, budget: { fund?: unknown }): string | null => idOf(budget.fund) ?? ctx.operatingId;

export const fundNameOf = (ctx: BudgetContext, fundId: string | null): string =>
  ctx.funds.find((f) => f.id === fundId)?.name || "Operating";

export const ownersSeeFund = (ctx: BudgetContext, fundId: string | null): boolean =>
  ctx.org?.owners_see_finances !== false && !!ctx.funds.find((f) => f.id === fundId)?.owner_visible;

export const fundsOnIn = (ctx: BudgetContext): boolean => gateOn(ctx.org, "funds");

export const yearLabelOf = (ctx: BudgetContext, year: number): string => fiscalYearLabel(year, ctx.startMonth);

export const linesOf = (ctx: BudgetContext, budgetId: string): BudgetLine[] =>
  normalizeBudgetLines(ctx.lines.filter((l) => idOf(l.budget) === budgetId));

export interface BudgetOut {
  id: string;
  year: number;
  /** The fund; Operating's budget carries Operating's id (null before any fund exists). */
  fundId: string | null;
  state: "draft" | "adopted";
  adoptedOn: string | null;
  startedFrom: string | null;
  document: { title: string; fileId: string } | null;
  lines: BudgetLine[];
  /** What it said before each change since it was adopted, oldest first. */
  versions: BudgetVersion[];
  /** The budget row's stamp, for the save-time check. A line edit restamps it (PATCH /budgets/[id]). */
  dateUpdated: string | null;
}

/** A budget as `viewer` sees it. An owner gets the PDF only when it is posted for owners. */
export function budgetOut(ctx: BudgetContext, b: any): BudgetOut {
  const doc = b.document && typeof b.document === "object" ? b.document : null;
  const fileId = idOf(doc?.file);
  const readable = !!doc && !!fileId && (ctx.viewer !== "owner" || (doc.status === "published" && (doc.audience ?? "owners") === "owners"));
  return {
    id: String(b.id),
    year: Number(b.fiscal_year),
    fundId: budgetFundId(ctx, b),
    state: b.state === "adopted" ? "adopted" : "draft",
    adoptedOn: b.adopted_on ? String(b.adopted_on).slice(0, 10) : null,
    startedFrom: b.started_from ?? null,
    document: readable ? { title: String(doc.title ?? "Budget"), fileId: fileId! } : null,
    lines: linesOf(ctx, String(b.id)),
    versions: budgetVersions(b.earlier_versions),
    dateUpdated: b.date_updated ?? null,
  };
}

/** The budgets the viewer may read: an owner's are adopted and on an owner-visible fund. */
export const visibleBudgets = (ctx: BudgetContext): any[] =>
  ctx.viewer !== "owner" ? ctx.budgets : ctx.budgets.filter((b) => b.state === "adopted" && ownersSeeFund(ctx, budgetFundId(ctx, b)));
