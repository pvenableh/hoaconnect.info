/**
 * The reads and the gate behind a vendor's page (docs/plan-finance-dashboard.md
 * §4b), shared by the page's route and the list of vendors that have one.
 *
 * The board's answer is for the people GET /api/org/expenses serves: admins and
 * board seats (money:read), not a manager. An owner's needs both switches,
 * "Owners can see Finances" and "Show vendors on Finances".
 */
import type { H3Event } from "h3";
import { FIN_EXPENSE_FIELDS } from "#core/server/utils/finance-rows";
import { memberNamesOf, requireFinancesViewer } from "#core/server/utils/finances-viewer";
import { booksStartFrom, booksStartSpecs } from "#core/shared/bank/past-rows";
import { RESIDENCY_UNIT_FIELDS } from "#core/shared/members/residency";
import { monthYear } from "#core/shared/finance/month-totals";
import { startMonthFrom, type FinFund } from "#core/shared/reporting/finances";
import type { OwnerVendorInput, VendorExpense } from "#core/shared/finance/vendor-page";

/** Expenses tied to a directory vendor (`vendorId`, or any), and what decides who may read them. */
export function vendorExpenseSpecs(orgId: string, vendorId?: string) {
  const members = orgMembersSpec(orgId);
  return {
    members: { ...members, fields: [...members.fields!, "member_type", ...RESIDENCY_UNIT_FIELDS] },
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "fiscal_year_start_month", "owners_see_finances", "owners_see_vendors"], limit: 1 },
    funds: { collection: "finance_funds", filter: { organization: { _eq: orgId } }, fields: ["id", "name", "kind", "status", "owner_visible", "opening_balance_date", "date_created"], limit: -1 },
    expenses: {
      collection: "payment_expenses",
      filter: { organization: { _eq: orgId }, vendor_ref: vendorId ? { _eq: vendorId } : { _nnull: true } },
      fields: [...FIN_EXPENSE_FIELDS, "date_created"],
      limit: -1,
    },
    ...booksStartSpecs(orgId),
    // Months the board typed, in use: Finances shows them in place of the year's recorded expenses (spec §6.6).
    typedMonths: { collection: "month_totals", filter: { organization: { _eq: orgId }, set_aside_at: { _null: true } }, fields: ["month"], limit: -1 },
  };
}

export type VendorExpenseViewer =
  | { viewer: "board"; expenses: VendorExpense[]; funds: FinFund[]; startMonth: unknown; typedYears: number[] }
  /** `shown` is false while the community keeps vendors off Finances. */
  | { viewer: "owner"; shown: boolean; input: OwnerVendorInput };

/** The caller's view of rows read by `vendorExpenseSpecs`; 403 for anyone with none. The route asks `requireModule` next. */
export async function requireVendorExpenseViewer(event: H3Event, orgId: string, read: Record<string, any[]>): Promise<VendorExpenseViewer> {
  const members = read.members ?? [];
  const org = read.org?.[0] ?? null;
  const expenses = (read.expenses ?? []) as VendorExpense[];
  const startMonth = startMonthFrom(org?.fiscal_year_start_month);
  const typedYears = [...new Set((read.typedMonths ?? []).map((m) => monthYear(m.month, startMonth)))];
  const access = await moneyAccessFrom(event, members, seatsOfMembers(members, orgId));
  if (access.canRead) {
    // A draft is someone's work in progress, as on the Expenses page.
    return { viewer: "board", expenses: access.canEnter ? expenses : expenses.filter((e) => e.status !== "draft"), funds: read.funds ?? [], startMonth, typedYears };
  }
  // Finances' "board" answer without money:read is the bookkeeper grant's: expenses are not included in it.
  if ((await requireFinancesViewer(event, orgId, members, org)) !== "owner") throw createError({ statusCode: 403, message: "Board or admin access required" });
  return {
    viewer: "owner",
    shown: org?.owners_see_vendors === true,
    input: { expenses, funds: read.funds ?? [], memberNames: memberNamesOf(members), startMonth, booksStart: booksStartFrom(read), typedYears },
  };
}
