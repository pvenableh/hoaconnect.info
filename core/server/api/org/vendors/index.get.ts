/**
 * GET /api/org/vendors?orgId=&q= — the vendor field on the expense form:
 * the directory searched by a vendor's name and its other names (the
 * `payment_names` rows), so "FPL" finds Florida Power & Light. When nothing
 * matches, `near` lists vendors that look like what was typed, shown before
 * "Add X as a Vendor" (docs/plan-finance-dashboard.md §4a).
 *
 * money:enter, then the Expenses module. Archived and inactive vendors are
 * never offered. One batched read.
 */
import { nearMatches, searchVendors } from "#core/shared/finance/vendors";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = String(query.orgId ?? "");
  await requireMoneyEnter(event, orgId);
  await requireModule(event, orgId, "expenses");
  const q = String(query.q ?? "").trim().slice(0, 120);

  const { vendors, names } = await readDirectory(orgId);
  const hits = searchVendors(vendors, names, q);
  return { vendors: hits, near: q && !hits.length ? nearMatches(vendors, names, q) : [] };
});
