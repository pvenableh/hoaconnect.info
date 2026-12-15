/**
 * GET /api/org/vendors/tidy?orgId= — Vendors to tidy (docs/plan-finance-dashboard.md §4a):
 * each distinct typed vendor name on a counted expense that has no directory
 * vendor, with its count and total, for the board to assign or add.
 *
 * money:read (the board and admins), then the Expenses module. One batched read.
 */
import { tidyGroups } from "#core/shared/finance/vendors";

export default defineEventHandler(async (event) => {
  const orgId = await requireMoneyRead(event);
  await requireModule(event, orgId, "expenses");
  const read = (await readItemsBatch({
    expenses: {
      collection: "payment_expenses",
      fields: ["id", "vendor", "vendor_ref", "amount", "status"],
      filter: { organization: { _eq: orgId }, vendor_ref: { _null: true }, vendor: { _nnull: true } },
      limit: -1,
    },
  })) as Record<string, any[]>;
  const groups = tidyGroups(read.expenses ?? []);
  return { groups: groups.map(({ expenseIds, ...g }) => ({ ...g, count: g.count })) };
});
