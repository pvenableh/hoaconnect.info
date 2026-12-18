/**
 * POST /api/org/bank/transactions/:id/record-expense — a money-out feed row
 * becomes a paid expense linked to it (docs/plan-finance-dashboard.md §4a.3,
 * F7). Body `{ orgId, category, title?, vendor?, confirmNew? }`.
 *
 * The amount and the day are the row's. The expense is `paid` with
 * `paid_at_bank` true and no approval round (F7: the money already left; it is
 * marked "Paid at the bank" and listed for the board). `vendor` is a directory
 * vendor (default: the one confirmed on the row); `title` defaults to the
 * vendor's name or the bank's wording. One `expense_recorded` Ledger line.
 *
 * An expense of the same amount, not yet linked (paid and near the day, or
 * approved or submitted and not yet paid: bank-row-expense.ts), may be the
 * same spending: the route answers 409 `matching_expense` with those expenses
 * until `confirmNew: true` says it is a different one (link one instead with
 * PATCH /api/org/bank/transactions/:id { expense }). A replay (double press,
 * two people at once) makes one expense: its id comes from the row
 * (bank-row-expense.ts), and a retry after a failure finishes the link.
 *
 * Who: `canMatch` (admins, seats with `money:enter`), then the bank feed, then
 * Expenses. Feed rows only: a row before the books start belongs to Past Years.
 */
import { z } from "zod";
import { EXPENSE_CATEGORY_KEYS } from "#core/shared/finance/categories";
import { bankGate, bankOrgId, bankRefId, guardBank, refuseBank, transactionOut } from "#core/server/utils/bank";
import { refuseRow } from "#core/server/utils/bank-row-deposit";
import { bookRowExpense, expenseIdsFor, linkedElsewhere, matchingExpenses, pickExpenseId, refuseUnexpensableRow, rowExpenseSpecs } from "#core/server/utils/bank-row-expense";
import { learnFromRows, type LearnRow } from "#core/server/utils/bank-learner";
import { vendorLabel } from "#core/shared/finance/vendors";

const body = z
  .object({
    orgId: z.string().min(1),
    category: z.enum(EXPENSE_CATEGORY_KEYS, { message: "Choose a category." }),
    title: z.string().trim().min(1).max(255).optional(),
    vendor: z.string().uuid().nullable().optional(),
    confirmNew: z.boolean().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId);
  const viewer = await bankGate(event, orgId, "canMatch", "Recording an expense from the bank");
  await requireModule(event, orgId, "expenses");
  const parsed = body.safeParse(raw);
  if (!parsed.success) refuseRow(400, "bad_body", parsed.error.issues[0]?.message ?? "Check the form.");
  const { category, title, vendor: vendorId, confirmNew } = parsed.data!;

  const rowId = String(getRouterParam(event, "id") ?? "").trim();
  if (!rowId) refuseBank(404, "not_found");
  const ids = expenseIdsFor(orgId, rowId);
  const read = (await guardBank(() => readItemsBatch(rowExpenseSpecs(orgId, rowId, ids)))) as Record<string, any[]>;
  const row = read.row?.[0];
  const account = row ? (read.accounts ?? []).find((a: any) => a.id === bankRefId(row.account)) : null;

  const pick = pickExpenseId(ids, read.own ?? [], linkedElsewhere(read, rowId));
  const matchedHere = !!pick?.existing && row?.match_kind === "expense" && bankRefId(row.expense) === pick.id;
  // A replay: the expense this row made is made and linked; answer as the first did.
  if (matchedHere) return { expense: { id: pick!.id }, transaction: transactionOut(row), replayed: true };

  refuseUnexpensableRow(row, account, read);
  if ((row.match_kind ?? "none") !== "none") refuseBank(409, "already_matched");
  if (!pick) refuseRow(409, "too_many_voids", "This row's expense was voided several times. Link an expense to it by hand.");

  if (!pick!.existing) {
    const near = matchingExpenses(read, row);
    if (near.length && !confirmNew) {
      throw createError({ statusCode: 409, statusMessage: "A matching expense is already recorded. Link it instead, or record a new one.", data: { reason: "matching_expense", expenses: near } });
    }
  }

  // The vendor: the one asked for, else the one confirmed on the row. Always a directory vendor.
  const confirmed = row.vendor && typeof row.vendor === "object" ? { id: String(row.vendor.id), label: vendorLabel(row.vendor) } : null;
  const chosen = vendorId ? await requireDirectoryVendor(orgId, vendorId) : confirmed;
  const { patch, created, recorded } = await bookRowExpense({ orgId, session, viewer, row, account: account!, pick: pick!, category, title, chosen });

  // What a person just said about this payee (spec §6.2): never fails the save.
  await learnFromRows(orgId, [{ ...row, answer: { kind: "expense", category, vendor: chosen?.id ?? null, fund: null } } as LearnRow]);

  return { expense: { id: pick!.id }, transaction: transactionOut({ ...row, ...patch }), created, recorded };
});
