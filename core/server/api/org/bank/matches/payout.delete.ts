/**
 * DELETE /api/org/bank/matches/payout?orgId&transactionId — undo a payout
 * match (docs/spec-payments-desk.md §7.3).
 *
 * The row goes back to unmatched and the payout loses its `bank_transaction`,
 * and its `bank_account` when the match gave it (the account's mask is not the
 * one Stripe named). A row not matched to a payout answers `unmatched: false`.
 * Who: `canMatchDeposits`, then the Track module; 409 before the bank schema.
 *
 * An uploaded statement row is refused (409 `before_start`): it is never
 * matched. A feed row from before the books' start may still be unmatched,
 * so a match made before the start was guarded can be undone.
 */
import { updateItem } from "@directus/sdk";
import { TRANSACTION_FIELDS, bankGate, bankOrgId, bankRefId, guardBank, isUploadedRow, readBankRows, refuseBank, refuseBeforeStart, transactionOut } from "#core/server/utils/bank";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, q.orgId ?? raw.orgId);
  await bankGate(event, orgId, "canMatchDeposits", "Undoing a payout match");
  const id = String(q.transactionId ?? raw.transactionId ?? "").trim();

  const org = { organization: { _eq: orgId } };
  const [row] = id ? await readBankRows("bank_transactions", { filter: { id: { _eq: id }, ...org }, fields: [...TRANSACTION_FIELDS], limit: 1 }) : [];
  if (!row) return refuseBank(404, "not_found");
  if (isUploadedRow(row)) refuseBeforeStart(null, [id]);
  if (row.match_kind !== "payout") return { transaction: transactionOut(row), unmatched: false };

  const payoutId = bankRefId(row.payout);
  const patch = { match_kind: "none", payout: null, matched_by: null, matched_at: null };
  const d = getTypedDirectus();
  await guardBank(() => d.request(updateItem("bank_transactions" as any, id, { ...patch, payout_key: null } as any, { fields: ["id"] } as any)));
  if (payoutId) {
    const [payout] = await readBankRows("stripe_payouts", { filter: { id: { _eq: payoutId }, ...org }, fields: ["id", "bank_account", "destination_last4"], limit: 1 });
    if (payout) {
      const accountId = bankRefId(payout.bank_account);
      const [account] = accountId ? await readBankRows("bank_accounts", { filter: { id: { _eq: accountId }, ...org }, fields: ["id", "mask"], limit: 1 }) : [];
      const given = !!account && accountId === bankRefId(row.account) && account.mask !== payout.destination_last4;
      await d.request(updateItem("stripe_payouts" as any, payoutId, { bank_transaction: null, ...(given ? { bank_account: null } : {}) } as any));
    }
  }
  await postLedgerSafely(orgId);
  return { transaction: transactionOut({ ...row, ...patch }), unmatched: true };
});
