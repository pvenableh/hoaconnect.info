/**
 * DELETE /api/org/bank/matches/deposit?orgId&transactionId (or the same in
 * the body) — undo a deposit match (docs/spec-bank-accounts.md §4).
 *
 * Clears both sides: the row goes back to unmatched, and the deposit loses the
 * `bank_account` the match gave it. A row that is not matched to a deposit
 * (already undone: a double click) answers `unmatched: false` and writes
 * nothing. Who: `canMatchDeposits`, then the Track module; 409 before the
 * bank schema.
 *
 * An uploaded statement row is refused (409 `before_start`): it is never
 * matched. A feed row from before the books' start may still be unmatched,
 * so a match made before the start was guarded can be undone.
 */
import { updateItem } from "@directus/sdk";
import { TRANSACTION_FIELDS, bankGate, bankOrgId, bankRefId, guardBank, isUploadedRow, readBankRows, refuseBank, refuseBeforeStart, transactionOut } from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, q.orgId ?? raw.orgId);
  await bankGate(event, orgId, "canMatchDeposits", "Undoing a deposit match");
  const id = String(q.transactionId ?? raw.transactionId ?? "").trim();

  const [row] = id ? await readBankRows("bank_transactions", { filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: [...TRANSACTION_FIELDS], limit: 1 }) : [];
  if (!row) return refuseBank(404, "not_found");
  if (isUploadedRow(row)) refuseBeforeStart(null, [id]);
  if (row.match_kind !== "deposit") return { transaction: transactionOut(row), unmatched: false };

  const depositId = bankRefId(row.deposit);
  const patch = { match_kind: "none", deposit: null, matched_by: null, matched_at: null };
  const d = getTypedDirectus();
  await guardBank(() => d.request(updateItem("bank_transactions" as any, id, patch as any, { fields: ["id"] } as any)));
  if (depositId) {
    const [deposit] = await readBankRows("payment_deposits", { filter: { id: { _eq: depositId }, organization: { _eq: orgId } }, fields: ["id", "bank_account"], limit: 1 });
    // Only the account this row gave it: one set some other way stays.
    if (deposit && bankRefId(deposit.bank_account) === bankRefId(row.account)) {
      await guardBank(() => d.request(updateItem("payment_deposits" as any, depositId, { bank_account: null } as any, { fields: ["id"] } as any)));
    }
  }
  await postLedgerFor(orgId);
  return { transaction: transactionOut({ ...row, ...patch }), unmatched: true };
});
