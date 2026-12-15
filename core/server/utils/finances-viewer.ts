/**
 * Who reads a community's Finances, and as whom (docs/plan-finance-dashboard.md
 * §4): shared by the Finances page's route and a vendor's page, so both refuse
 * the same people. From rows the route already read; no reads of its own.
 */
import type { H3Event } from "h3";
import type { FinancesViewer } from "#core/shared/reporting/finances";
import { standingFor } from "#core/shared/members/residency";
import { capabilitiesFor } from "#core/shared/permissions";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/**
 * "board" for a seat, an admin or a manager with the bookkeeper grant; "owner"
 * for an owner, or an owner's representative, while the community shows owners
 * Finances. 403 for everyone else. `members` carry `member_type` and
 * RESIDENCY_UNIT_FIELDS.
 */
export async function requireFinancesViewer(event: H3Event, orgId: string, members: readonly any[], org: Record<string, any> | null): Promise<FinancesViewer> {
  const hats = await orgHatsFrom(event, members, seatsOfMembers(members as any[], orgId));
  if (hats.isAdmin || capabilitiesFor(hats.offices).includes("money:read") || hats.managerGrants?.bookkeeper === true) return "board";
  const own = members.filter((m) => m.status === "active" && String(idOf(m.user) ?? "") === hats.userId);
  const isOwner = !hats.managerGrants && own.some((m) => standingFor(m) === "owner");
  if (!isOwner) throw createError({ statusCode: 403, message: "Finances are for owners and the board." });
  if (org?.owners_see_finances === false) throw createError({ statusCode: 403, message: "This community shows Finances to the board only." });
  return "owner";
}

/**
 * The page's module, asked after the viewer: Expenses, or (docs/spec-finance-dashboard.md §6.3)
 * Financial reports, where the board may type months; an owner then needs one
 * typed. 404 otherwise. Answers whether the community records expenses.
 */
export async function requireFinancesModule(event: H3Event, orgId: string, viewer: FinancesViewer, org: Record<string, any> | null): Promise<boolean> {
  const modules = (await orgGateOf(event, orgId))?.modules;
  if (moduleOn(modules, "expenses")) return true;
  if (moduleOn(modules, "financial_reports") && (viewer === "board" || org?.month_totals_on === true)) return false;
  await requireModule(event, orgId, "expenses");
  return false;
}

/** Who types months: an admin or the Treasurer, where Financial reports is on (the statement is filed there). From rows already read. */
export async function mayTypeMonths(event: H3Event, orgId: string, members: readonly any[]): Promise<boolean> {
  if (!moduleOn((await orgGateOf(event, orgId))?.modules, "financial_reports")) return false;
  const hats = await orgHatsFrom(event, members, seatsOfMembers(members as any[], orgId));
  return hats.isAdmin || capabilitiesFor(hats.offices).includes("money:bill");
}

/** Lower-cased full names of everyone in the community, as the Finances reader takes them. */
export const memberNamesOf = (members: readonly any[]): Set<string> =>
  new Set(members.map((m) => [m.first_name, m.last_name].filter(Boolean).join(" ").trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean));
