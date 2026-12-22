/**
 * DELETE /api/org/bank/matches/transfer?orgId&transactionId (or the same in
 * the body) — undo a confirmed transfer pair (docs/spec-bank-accounts.md §4).
 * Either row of the pair names it.
 *
 *   same fund          the two rows go back to unmatched
 *   proposed transfer  nobody has decided it yet: it is voided, its approval
 *                      closes as superseded, and the rows go back (as
 *                      POST funds/transfers/[id]/void does). Once anyone has
 *                      decided, 409 `transfer_decided`
 *   proposed, from I Moved It or by hand  the rows go back; the transfer stays
 *                      proposed and waits for the bank again
 *   rejected or void   the rows go back (a rejection already released them;
 *                      this covers rows linked before that)
 *   approved or done   409 `transfer_done`: the fund move is on the books.
 *                      Move the money back with a transfer the other way
 *
 * A row that is not in a pair (a double click) answers `unpaired: false` and
 * writes nothing. Who: `canMatch`, then the Track module; 409 before the bank
 * schema.
 *
 * An uploaded statement row is refused (409 `before_start`): it is never
 * matched. A feed row from before the books' start may still be unmatched,
 * so a match made before the start was guarded can be undone.
 */
import { updateItem, updateItems } from "@directus/sdk";
import { loadApprovals, loadDecisions, loadTransfer, releaseBankPair, supersede } from "#core/server/utils/money-approvals";
import { TRANSACTION_FIELDS, bankGate, bankOrgId, bankRefId, guardBank, isUploadedRow, readBankRows, refuseBank, refuseBeforeStart, transactionOut } from "#core/server/utils/bank";

const refuse = (reason: string, message: string): never => {
  throw createError({ statusCode: 409, statusMessage: message, data: { reason } });
};

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, q.orgId ?? raw.orgId);
  await bankGate(event, orgId, "canMatch", "Undoing a transfer pair");
  const id = String(q.transactionId ?? raw.transactionId ?? "").trim();

  const org = { organization: { _eq: orgId } };
  const [row] = id ? await readBankRows("bank_transactions", { filter: { ...org, id: { _eq: id } }, fields: [...TRANSACTION_FIELDS], limit: 1 }) : [];
  if (!row) return refuseBank(404, "not_found");
  if (isUploadedRow(row)) refuseBeforeStart(null, [id]);
  if (row.match_kind !== "transfer") return { transaction: transactionOut(row), unpaired: false };

  const transferId = bankRefId(row.transfer);
  const clear = { match_kind: "none", transfer: null, pair: null, matched_by: null, matched_at: null };
  let voided = false;
  if (transferId) {
    const transfer = await loadTransfer(orgId, transferId).catch(() => null);
    const status = transfer?.status ?? null;
    if (status === "approved" || status === "done") {
      refuse("transfer_done", "That transfer is recorded between the funds. Move the money back with a transfer the other way.");
    }
    // A move recorded by I Moved It stands on its own: undoing the pair only takes its rows away.
    const [kept] = status === "proposed" ? await readBankRows("fund_transfers", { filter: { ...org, id: { _eq: transferId } }, fields: ["source"], limit: 1 }) : [];
    if (status === "proposed" && kept?.source !== "manual") {
      const approvalId = bankRefId(transfer.approval);
      const approval = approvalId ? ((await loadApprovals(orgId, { id: { _eq: approvalId } }))[0] ?? null) : null;
      if (approval && ((await loadDecisions([approval.id])).get(approval.id)?.length ?? 0) > 0) {
        refuse("transfer_decided", "Someone has already decided that transfer, so the pair stays.");
      }
      await getTypedDirectus().request(updateItem("fund_transfers" as never, transferId as never, { status: "void" } as never));
      await supersede(approval, new Date().toISOString());
      voided = true;
    }
    // Both rows carry the transfer: one write releases them.
    await guardBank(() => releaseBankPair(orgId, transferId));
  } else {
    // A same-fund pair: the row and its pair, while they are still paired with each other.
    const ids = [id, bankRefId(row.pair)].filter((x): x is string => !!x);
    const rows = await readBankRows("bank_transactions", { filter: { ...org, id: { _in: ids }, match_kind: { _eq: "transfer" } }, fields: ["id", "pair"], limit: 2 });
    const mine = rows.filter((r) => r.id === id || bankRefId(r.pair) === id).map((r) => String(r.id));
    if (mine.length) await guardBank(() => getTypedDirectus().request(updateItems("bank_transactions" as any, mine, clear as any, { fields: ["id"] } as any)));
  }
  await postLedgerFor(orgId);
  return { transaction: transactionOut({ ...row, ...clear }), unpaired: true, voided };
});
