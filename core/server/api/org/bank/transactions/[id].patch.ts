/**
 * PATCH /api/org/bank/transactions/:id — { orgId, note?, match_kind?,
 * expense? } (docs/spec-bank-accounts.md §4, Q9).
 *
 *   note        up to 500 characters, or null
 *   match_kind  `ignored` (a row that is not matched) or `none` (puts an
 *               ignored row back, or unlinks its expense)
 *   expense     an expense id: paid, this community's, the same amount as the
 *               outflow, and not linked to another row; or null to unlink
 *
 * A deposit or transfer match is the matches routes' to make and undo (409
 * `already_matched` here). A row the bank removed cannot be matched.
 * An uploaded statement row takes a note only: linking an expense or ignoring
 * it is refused (409 `before_start`; Past Years has "Not ours"). A feed row
 * dated before the books' start is unchanged here (spec-past-books §3).
 * Who: admins and seats with `money:enter` (`canMatch`), then the Track module.
 */
import { updateItem } from "@directus/sdk";
import { cents } from "#core/shared/money/charge-corrections";
import { learnFromRows, type LearnRow } from "#core/server/utils/bank-learner";
import type { Answer } from "#core/shared/bank/payee-memory";
import { TRANSACTION_FIELDS, bankGate, bankOrgId, guardBank, bankRefId, isUploadedRow, readBankRows, refuseBank, refuseBeforeStart, transactionOut } from "#core/server/utils/bank";
import { loanExpenseIds, loanExpenseSpec } from "#core/server/utils/loan-spending";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId);
  const viewer = await bankGate(event, orgId, "canMatch", "Matching a bank row");

  const [row] = id ? await readBankRows("bank_transactions", { filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: [...TRANSACTION_FIELDS], limit: 1 }) : [];
  if (!row) refuseBank(404, "not_found");
  const kind = (row.match_kind ?? "none") as string;
  if (isUploadedRow(row) && (raw?.expense !== undefined || raw?.match_kind !== undefined)) refuseBeforeStart(null, [id]);

  const patch: Record<string, unknown> = {};
  let linked: Record<string, any> | null = null;
  const clearMatch = { match_kind: "none", expense: null, matched_by: null, matched_at: null };

  if (raw?.note !== undefined) {
    if (raw.note !== null && (typeof raw.note !== "string" || raw.note.length > 500)) refuseBank(400, "bad_note");
    patch.note = raw.note === null ? null : raw.note.trim() || null;
  }

  if (raw?.expense !== undefined) {
    if (kind === "deposit" || kind === "transfer" || kind === "payout" || kind === "loan") refuseBank(409, "already_matched");
    if (raw.expense === null) {
      if (kind === "expense") Object.assign(patch, clearMatch);
    } else {
      if (row.removed_at) refuseBank(409, "row_removed");
      const expenseId = typeof raw.expense === "string" ? raw.expense.trim() : "";
      const [expense] = expenseId
        ? await readBankRows("payment_expenses", { filter: { id: { _eq: expenseId }, organization: { _eq: orgId } }, fields: ["id", "status", "amount", "category", "vendor_ref"], limit: 1 })
        : [];
      const amount = cents(row.amount);
      if (!expense || expense.status !== "paid" || amount >= 0 || cents(expense.amount) !== -amount) refuseBank(400, "bad_expense");
      const taken = await readBankRows("bank_transactions", {
        filter: { organization: { _eq: orgId }, expense: { _eq: expense.id }, id: { _neq: id } },
        fields: ["id"],
        limit: 1,
      });
      if (taken.length || loanExpenseIds(await readBankRows("hoa_loan_entries", loanExpenseSpec(orgId))).includes(String(expense.id))) refuseBank(409, "expense_taken");
      linked = expense;
      Object.assign(patch, { match_kind: "expense", expense: expense.id, matched_by: viewer.userId, matched_at: new Date().toISOString() });
    }
  }

  if (raw?.match_kind !== undefined) {
    if (raw.match_kind !== "ignored" && raw.match_kind !== "none") refuseBank(400, "bad_match_kind");
    if (raw.expense === undefined) {
      if (raw.match_kind === "ignored") {
        if (kind !== "none" && kind !== "ignored") refuseBank(409, "already_matched");
        if (kind === "none") Object.assign(patch, { match_kind: "ignored", matched_by: viewer.userId, matched_at: new Date().toISOString() });
      } else if (kind === "ignored" || kind === "expense") {
        Object.assign(patch, clearMatch);
      } else if (kind !== "none") {
        refuseBank(409, "already_matched");
      }
    }
  }

  if (!Object.keys(patch).length) refuseBank(400, "nothing_to_change");
  await guardBank(() => getTypedDirectus().request(updateItem("bank_transactions" as any, id, patch as any, { fields: ["id"] } as any)));
  // Ignored, linked or put back is a person's answer about the payee (spec §6.2); a note is not.
  if (typeof patch.match_kind === "string") {
    const answer: Answer | null =
      patch.match_kind === "ignored" ? { kind: "not_ours", category: null, vendor: null, fund: null }
      : patch.match_kind === "expense" ? { kind: "expense", category: linked?.category ?? null, vendor: bankRefId(linked?.vendor_ref), fund: null }
      : null;
    await learnFromRows(orgId, [{ ...row, answer } as LearnRow]);
  }
  await postLedgerSafely(orgId);
  return { transaction: transactionOut({ ...row, ...patch }) };
});
