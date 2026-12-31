/**
 * POST /api/org/bank/transactions/confirm-group — one confirm records a payee
 * group of money-out feed rows (docs/spec-bank-learner.md §7). Body
 * `{ orgId, key, rowIds, category, vendor? }`: the payee key and the rows the
 * person saw.
 *
 * The server re-reads the rows and writes only those still waiting with that
 * key, each through record-expense's writer (`bookRowExpense`: one expense per
 * row, id from the row). Everything else is left alone and counted:
 * `handled` (matched, removed, pending or another key since), `notGroupable`
 * (money in, a person rail, before the books start, a hidden account), and
 * `held` (a possible matching expense: named, never recorded twice). A repeat
 * writes nothing. The learner is taught once, after the writes, and never
 * fails the save.
 *
 * Who: `canMatch`, then the bank feed (bankGate), then Expenses.
 */
import { z } from "zod";
import { EXPENSE_CATEGORY_KEYS } from "#core/shared/finance/categories";
import { payeeOfRow, storedPayeeKey } from "#core/shared/bank/payee-key";
import { cents } from "#core/shared/money/charge-corrections";
import { vendorLabel } from "#core/shared/finance/vendors";
import { FEED_ONLY, TRANSACTION_FIELDS, bankGate, bankOrgId, bankRefId, booksStartFrom, booksStartSpecs, guardBank, isBeforeStart } from "#core/server/utils/bank";
import { refuseRow } from "#core/server/utils/bank-row-deposit";
import { loanExpenseSpec } from "#core/server/utils/loan-spending";
import { bookRowExpenses, expenseIdsFor, linkedElsewhere, matchingExpenses, pickExpenseId } from "#core/server/utils/bank-row-expense";
import { learnFromRows } from "#core/server/utils/bank-learner";

const MAX_ROWS = 200;

const body = z
  .object({
    orgId: z.string().min(1),
    key: z.string().min(1).max(200),
    rowIds: z.array(z.string().min(1)).min(1).max(MAX_ROWS),
    category: z.enum(EXPENSE_CATEGORY_KEYS, { message: "Choose a category." }),
    vendor: z.string().uuid().nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId);
  const viewer = await bankGate(event, orgId, "canMatch", "Recording expenses from the bank");
  await requireModule(event, orgId, "expenses");
  const parsed = body.safeParse(raw);
  if (!parsed.success) refuseRow(400, "bad_body", parsed.error.issues[0]?.message ?? "Check the form.");
  const { key, category, vendor: vendorId } = parsed.data!;
  const rowIds = [...new Set(parsed.data!.rowIds)];

  const chosenVendor = vendorId ? await requireDirectoryVendor(orgId, vendorId) : null;
  const org = { organization: { _eq: orgId } };
  const ids = new Map(rowIds.map((id) => [id, expenseIdsFor(orgId, id)]));
  // One read for every row: the rows, accounts, books' start, their own expenses and the expenses a row could link.
  const read = (await guardBank(() =>
    readItemsBatch({
      ...booksStartSpecs(orgId),
      rows: {
        collection: "bank_transactions",
        fields: [...TRANSACTION_FIELDS, "vendor.id", "vendor.company", "vendor.name", "vendor.default_category"],
        filter: { ...org, ...FEED_ONLY, id: { _in: rowIds } },
        limit: -1,
      },
      accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "status", "fund"], filter: org, limit: -1 },
      own: { collection: "payment_expenses", fields: ["id", "status", "amount"], filter: { ...org, id: { _in: [...ids.values()].flat() } }, limit: -1 },
      paid: { collection: "payment_expenses", fields: ["id", "title", "vendor", "amount", "status", "paid_date", "expense_date"], filter: { ...org, status: { _in: ["paid", "approved", "submitted"] } }, limit: -1 },
      linked: { collection: "bank_transactions", fields: ["id", "expense"], filter: { ...org, match_kind: { _eq: "expense" } }, limit: -1 },
      loanPaid: loanExpenseSpec(orgId),
    } as any),
  )) as Record<string, any[]>;
  const start = booksStartFrom(read);
  const byId = new Map((read.rows ?? []).map((r) => [String(r.id), r]));
  const accounts = new Map((read.accounts ?? []).map((a) => [String(a.id), a]));

  const out = { recorded: 0, handled: 0, notGroupable: 0, held: [] as Array<{ id: string; expenses: unknown[] }>, expenses: [] as string[] };
  const taught: Array<Record<string, any>> = [];
  const items: Array<Parameters<typeof bookRowExpenses>[0]["items"][number]> = [];
  for (const id of rowIds) {
    const row = byId.get(id);
    const account = row ? accounts.get(bankRefId(row.account) ?? "") : null;
    // Gone, wrong feed, hidden account: not this group's to write.
    if (!row || !account || account.status === "hidden") { out.notGroupable++; continue; }
    const payee = { key: storedPayeeKey(row), rail: payeeOfRow(row).rail };
    // Never grouped: money in (Q2), a person rail, a row of the books before the start.
    if (cents(row.amount) >= 0 || payee.rail === "person" || isBeforeStart(row, start)) { out.notGroupable++; continue; }
    // Someone handled it since (or it is not the key the person saw), or it is not waiting: left alone, counted.
    if (payee.key !== key || (row.match_kind ?? "none") !== "none" || row.removed_at || row.pending) { out.handled++; continue; }
    const pick = pickExpenseId(ids.get(id)!, (read.own ?? []).filter((e) => ids.get(id)!.includes(String(e.id))), linkedElsewhere(read, id));
    if (!pick) { out.handled++; continue; }
    if (!pick.existing) {
      const near = matchingExpenses(read, row);
      if (near.length) { out.held.push({ id, expenses: near }); continue; }
    }
    const chosen = chosenVendor ?? (row.vendor && typeof row.vendor === "object" ? { id: String(row.vendor.id), label: vendorLabel(row.vendor) } : null);
    items.push({ row, account, pick, category, chosen });
    out.expenses.push(pick.id);
    taught.push({ ...row, answer: { kind: "expense", category, vendor: chosen?.id ?? null, fund: null } });
  }
  // Every row in two writes (the expenses, then the links), not two per row.
  if (items.length) await bookRowExpenses({ orgId, session, viewer, items });
  out.recorded = items.length;
  // What a person just said about this payee (spec §6.2): one write, never fails the save.
  if (taught.length) await learnFromRows(orgId, taught as any);
  return out;
});
