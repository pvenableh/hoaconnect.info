/**
 * GET /api/org/bank/transactions/:id/expense-candidates?orgId= — paid
 * expenses that could be this money-out row (same amount, within ten days,
 * not linked to another row), for the Record as Expense sheet to offer
 * "Link it instead" before it makes a second (docs/plan-finance-dashboard.md
 * §4a.3). Also the row's confirmed vendor, to fill the sheet.
 *
 * Who: `canMatch`, then the bank feed, then Expenses. One batched read.
 */
import { bankGate, bankOrgId, bankRefId, guardBank, refuseBank } from "#core/server/utils/bank";
import { expenseIdsFor, linkedElsewhere, matchingExpenses, pickExpenseId, refuseUnexpensableRow, rowExpenseSpecs } from "#core/server/utils/bank-row-expense";
import { vendorLabel } from "#core/shared/finance/vendors";

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  await bankGate(event, orgId, "canMatch", "Recording an expense from the bank");
  await requireModule(event, orgId, "expenses");
  const rowId = String(getRouterParam(event, "id") ?? "").trim();
  if (!rowId) refuseBank(404, "not_found");
  const ids = expenseIdsFor(orgId, rowId);
  const read = (await guardBank(() => readItemsBatch(rowExpenseSpecs(orgId, rowId, ids)))) as Record<string, any[]>;
  const row = read.row?.[0];
  const account = row ? (read.accounts ?? []).find((a: any) => a.id === bankRefId(row.account)) : null;
  const own = pickExpenseId(ids, read.own ?? [], linkedElsewhere(read, rowId));
  if (own?.existing && row?.match_kind === "expense") return { recorded: true, candidates: [], vendor: null };
  refuseUnexpensableRow(row, account, read);
  const vendor = row.vendor && typeof row.vendor === "object" ? { id: String(row.vendor.id), label: vendorLabel(row.vendor), default_category: row.vendor.default_category ?? null } : null;
  return { recorded: false, candidates: matchingExpenses(read, row), vendor };
});
