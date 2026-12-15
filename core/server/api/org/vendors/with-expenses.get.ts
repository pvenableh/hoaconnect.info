/**
 * GET /api/org/vendors/with-expenses?orgId= — the ids of the vendors whose page
 * (GET /api/org/vendors/[id]/expenses) opens for the caller, so the members'
 * directory links those and no others. The same people and rules as that
 * route; an owner of a community that keeps vendors off Finances gets none.
 */
import { ownerVendorIds, vendorIdsWithExpenses } from "#core/shared/finance/vendor-page";
import { requireVendorExpenseViewer, vendorExpenseSpecs } from "#core/server/utils/vendor-expenses";

export default defineEventHandler(async (event): Promise<{ vendorIds: string[] }> => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const read = (await readItemsBatch(vendorExpenseSpecs(orgId))) as Record<string, any[]>;
  const view = await requireVendorExpenseViewer(event, orgId, read);
  await requireModule(event, orgId, "expenses");
  if (view.viewer === "board") return { vendorIds: vendorIdsWithExpenses(view.expenses) };
  return { vendorIds: view.shown ? ownerVendorIds(view.input) : [] };
});
