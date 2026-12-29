/**
 * GET /api/org/vendors/[id]/expenses?orgId= — one vendor and every expense
 * recorded to it, across all years (docs/plan-finance-dashboard.md §4b).
 *
 * Admins and board seats (the audience of GET /api/org/expenses): every
 * expense with its status, its id and whether a bank transaction is linked to
 * it (with the bank feed on). Owners, only while the community shows both
 * Finances and its vendors to them: what Finances counts for owners, as date,
 * title, category and amount. 403 for everyone else, then the Expenses module.
 *
 * 404 for a vendor of another community and, for an owner, for one with no
 * page (an owner who was paid, or money in a fund owners do not see): the same
 * answer, so it says nothing about which. Never a contact detail. One request.
 */
import { FEED_ONLY } from "#core/shared/bank/past-rows";
import { paidBeforeOpening } from "#core/shared/reporting/finances";
import { vendorLabel } from "#core/shared/finance/vendors";
import { boardVendorYears, ownerVendorYears, type VendorPageYear } from "#core/shared/finance/vendor-page";
import { requireVendorExpenseViewer, vendorExpenseSpecs } from "#core/server/utils/vendor-expenses";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (v: unknown): string => String((v && typeof v === "object" ? (v as { id?: unknown }).id : v) ?? "");

export interface VendorPageAnswer {
  viewer: "board" | "owner";
  name: string;
  years: VendorPageYear[];
  /** Board only: how much of it Finances leaves out, being inside a fund's opening balance. */
  beforeOpening?: number;
  /** Board only: the typed months ("YYYY-MM"), oldest first, with a paid expense listed here that Finances leaves out. */
  typedMonths?: string[];
}

export default defineEventHandler(async (event): Promise<VendorPageAnswer> => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const id = String(getRouterParam(event, "id") ?? "");
  const missing = () => createError({ statusCode: 404, message: "No such vendor." });
  // Directus refuses a filter on an id that is not one.
  if (!UUID.test(id)) throw missing();

  const read = (await readItemsBatch({
    ...vendorExpenseSpecs(orgId, id),
    vendor: { collection: "hoa_vendors", filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: ["id", "company", "name"], limit: 1 },
    bank: { collection: "bank_transactions", filter: { organization: { _eq: orgId }, expense: { vendor_ref: { _eq: id } }, removed_at: { _null: true }, ...FEED_ONLY }, fields: ["expense"], limit: -1 },
  })) as Record<string, any[]>;
  const view = await requireVendorExpenseViewer(event, orgId, read);
  if (view.viewer === "owner" && !view.shown) throw createError({ statusCode: 403, message: "This community shows its vendors' payments to the board only." });
  await requireModule(event, orgId, "expenses");

  const vendor = read.vendor?.[0];
  if (!vendor) throw missing();
  const name = vendorLabel(vendor);
  if (view.viewer === "owner") {
    const years = ownerVendorYears(view.input);
    if (!years) throw missing();
    return { viewer: "owner", name, years };
  }
  const bankOn = gateOn(await orgGateOf(event, orgId), "bank_feed");
  const atBank = new Set(bankOn ? (read.bank ?? []).map((b) => idOf(b.expense)) : []);
  const years = boardVendorYears({ expenses: view.expenses, atBank, startMonth: view.startMonth });
  const paidIn = new Set(years.flatMap((y) => y.lines.filter((l) => l.status === "paid").map((l) => l.date.slice(0, 7))));
  return { viewer: "board", name, years, typedMonths: view.typedMonths.filter((m) => paidIn.has(m)).sort(), beforeOpening: paidBeforeOpening(view.expenses, view.funds) };
});
