/**
 * The paid expense a bank money-out row becomes (docs/plan-finance-dashboard.md
 * §4a.3, F7): Record as Expense.
 *
 * The expense's id comes from the community and the row, so a row books one
 * expense however often it is asked: two people pressing at once, or a double
 * tap, compute one id and the database keeps one expense; a retry after a
 * failure finishes the link. After Unlink the expense stays (and is offered
 * back as a match, not made again). After a void the row is released
 * (`releaseBankRow`) and the voided expense keeps its id, so the next one is
 * made under the row's next id (`expenseIdsFor`, `pickExpenseId`).
 *
 * Feed rows only. A row dated before the books start, or from an uploaded
 * statement, belongs to Past Years (core/shared/bank/past-rows.ts).
 */
import { createHash } from "node:crypto";
import { createItem, updateItem } from "@directus/sdk";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { EXPENSE_CATEGORY_KEYS, expenseCategoryLabel } from "#core/shared/finance/categories";
import { buildExpenseRecordedEntry } from "#core/shared/ledger/entries";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { expenseCandidates } from "#core/shared/bank/expense-match";
import { FEED_ONLY, TRANSACTION_FIELDS, bankNum, bankRefId, booksStartFrom, booksStartSpecs, guardBank, refuseBank, requireAfterStart } from "#core/server/utils/bank";
import { refuseRow } from "#core/server/utils/bank-row-deposit";
import { cents } from "#core/shared/money/charge-corrections";

/** Voids a row can survive: the row's expense ids, one per attempt. */
const ATTEMPTS = 5;

/** The ids a row's expenses may have, in order. */
export function expenseIdsFor(orgId: string, rowId: string): string[] {
  return Array.from({ length: ATTEMPTS }, (_, n) => {
    const h = createHash("sha256").update(`bank-row-expense:${orgId}:${rowId}${n ? `:${n}` : ""}`).digest("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  });
}

/**
 * The id this request books under: the row's live expense when it has one
 * (`existing`: true, a replay), else the first id not used by an earlier,
 * voided attempt. One since linked to another row (`elsewhere`) is that row's
 * now: booking under it would count two bank rows as one expense. Null when
 * every attempt was used.
 */
export function pickExpenseId(ids: readonly string[], own: ReadonlyArray<{ id: string; status?: string | null }>, elsewhere: ReadonlySet<string> = new Set()): { id: string; existing: boolean } | null {
  const byId = new Map(own.map((e) => [String(e.id), e]));
  for (const id of ids) {
    const e = byId.get(id);
    if (!e) return { id, existing: false };
    if (e.status !== "void" && !elsewhere.has(id)) return { id, existing: true };
  }
  return null;
}

/** What the row's route reads: the row, its account, the books' start, the row's own expense and the paid expenses a row could link. */
export function rowExpenseSpecs(orgId: string, rowId: string, expenseIds: readonly string[]): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...booksStartSpecs(orgId),
    row: { collection: "bank_transactions", fields: [...TRANSACTION_FIELDS, "vendor.id", "vendor.company", "vendor.name", "vendor.default_category"], filter: { ...org, ...FEED_ONLY, id: { _eq: rowId } }, limit: 1 },
    accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "status", "fund"], filter: org, limit: -1 },
    own: { collection: "payment_expenses", fields: ["id", "status", "amount"], filter: { ...org, id: { _in: expenseIds } }, limit: -1 },
    paid: { collection: "payment_expenses", fields: ["id", "title", "vendor", "amount", "status", "paid_date", "expense_date"], filter: { ...org, status: { _in: ["paid", "approved", "submitted"] } }, limit: -1 },
    linked: { collection: "bank_transactions", fields: ["id", "expense"], filter: { ...org, match_kind: { _eq: "expense" } }, limit: -1 },
  };
}

/** Expenses linked to a feed row other than `rowId`. */
export const linkedElsewhere = (read: Record<string, any[]>, rowId: string): Set<string> =>
  new Set((read.linked ?? []).filter((r) => String(r.id) !== rowId).map((r) => bankRefId(r.expense)).filter((id): id is string => !!id));

/**
 * Expenses of the same amount that no other row has taken (the row's own, after an Unlink, included): paid ones within ten days of the row, and approved or submitted ones (not yet paid, so
 * counted twice if a second is made) from 5 days before to 45 days after their expense date. Each carries its status.
 */
export function matchingExpenses(read: Record<string, any[]>, row: Record<string, any>) {
  const taken = new Set((read.linked ?? []).map((r) => bankRefId(r.expense)).filter(Boolean));
  const free = (read.paid ?? []).filter((e) => !taken.has(String(e.id)));
  const byId = new Map(free.map((e) => [String(e.id), e]));
  return expenseCandidates({ ...row, match_kind: "none" } as any, free, 10, true).map((c) => {
    const e = byId.get(c.expenseId)!;
    return { id: c.expenseId, status: String(e.status), title: e.title ?? null, vendor: e.vendor ?? null, amount: bankNum(e.amount), date: String(e.paid_date ?? e.expense_date ?? "").slice(0, 10) || null, days: c.days };
  });
}

/** Refuses a row that cannot become an expense now (404 when it is not the community's feed). */
export function refuseUnexpensableRow(row: Record<string, any> | undefined, account: Record<string, any> | null | undefined, read: Record<string, any[]>): asserts row is Record<string, any> {
  if (!row || !account || account.status === "hidden") refuseBank(404, "not_found");
  requireAfterStart([row], booksStartFrom(read));
  if (row!.removed_at) refuseRow(409, "row_removed", "The bank no longer reports that row.");
  if (row!.pending) refuseRow(409, "row_pending", "That row is still pending at the bank. Record it once it posts.");
  if (cents(row!.amount) >= 0) refuseRow(400, "not_an_outflow", "Only money that went out can be recorded as an expense.");
}

/**
 * Books one feed row as a paid expense (the writer behind record-expense and
 * the payee group's confirm). The caller has already refused what cannot be
 * booked and picked the expense id. Writes the expense (unless `pick.existing`),
 * links the row, and writes the Ledger line; the ledger line never fails the save.
 */
export async function bookRowExpense(input: {
  orgId: string;
  session: { user?: unknown };
  viewer: { userId: string };
  row: Record<string, any>;
  account: Record<string, any>;
  pick: { id: string; existing: boolean };
  category: (typeof EXPENSE_CATEGORY_KEYS)[number];
  title?: string;
  chosen: { id: string; label: string } | null;
}): Promise<{ made: Record<string, any>; patch: Record<string, any>; created: boolean; recorded: boolean }> {
  const { orgId, session, viewer, row, account, pick, category, title, chosen } = input;
  const rowId = String(row.id);
  const amount = Math.abs(cents(row.amount)) / 100;
  const day = String(row.date).slice(0, 10);
  const name = String(row.merchant ?? row.name ?? "").replace(/\s+/g, " ").trim();
  const made = {
    id: pick.id,
    organization: orgId,
    // The bank's wording can name a person (a Zelle payment): it stays in paid_reference, never the title.
    title: title ?? (chosen?.label || expenseCategoryLabel(category)),
    vendor: chosen?.label ?? null,
    vendor_ref: chosen?.id ?? null,
    category,
    amount,
    status: "paid",
    paid_at_bank: true,
    paid_date: day,
    expense_date: day,
    paid_by: viewer.userId,
    entered_by: viewer.userId,
    paid_reference: `Bank: ${name || "feed row"}`.slice(0, 120),
    fund: bankRefId(account.fund),
  };

  let created = false;
  if (!pick.existing) {
    try {
      await getTypedDirectus().request(createItem("payment_expenses" as never, made as never));
      created = true;
    } catch (e) {
      // Two people recording the row at once: the other's expense is this row's.
      if (!isRecordNotUnique(e)) throw e;
    }
  }

  const now = new Date().toISOString();
  const patch = { match_kind: "expense", expense: pick.id, matched_by: viewer.userId, matched_at: now };
  await guardBank(() => getTypedDirectus().request(updateItem("bank_transactions" as never, rowId as never, patch as never)));

  let recorded = false;
  if (created) {
    const entry = buildExpenseRecordedEntry({
      organizationId: orgId,
      organizationName: await orgName(orgId),
      expense: { expenseId: pick.id, title: made.title, vendor: made.vendor, categoryLabel: expenseCategoryLabel(category), amount, paidDate: day },
      previousStatus: null,
      actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
      occurredAt: now,
      paidBy: null,
      paidReference: made.paid_reference,
      paidWithoutApproval: false,
    });
    if (entry) {
      try {
        await writeAuditEntry({ ...entry, payload: { ...entry.payload, paid_at_bank: true, bank_transaction: rowId } } as any);
        recorded = true;
      } catch (e) {
        console.error("[bank/record-expense] ledger write failed:", e);
      }
    }
  }
  return { made, patch, created, recorded };
}
