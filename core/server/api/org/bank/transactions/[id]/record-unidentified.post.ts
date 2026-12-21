/**
 * POST /api/org/bank/transactions/:id/record-unidentified — money in the bank
 * that nobody can name yet (docs/spec-payments-desk.md §18.1, D-39). Body
 * `{ orgId, clientKey, method, reference? }`.
 *
 * Books as Record as Payment does (the amount and day are the row's, a closed
 * one-payment deposit, the row matched), with no household and no allocations.
 * A row somebody has confirmed a unit or vendor on is recorded as theirs
 * instead (409). A replay of `clientKey` answers as the first.
 *
 * Who: `canMatchDeposits`, then Track, then payments, then the QuickBooks lock.
 */
import { requireModule } from "#core/server/utils/addons";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { readBatchWithOwners, refuseNotOurs } from "#core/server/utils/quickbooks";
import { recordUnidentified, unidentifiedReadSpecs } from "#core/server/utils/record-unidentified";
import { closeAndMatch, depositIdFor, depositMaker, refuseRow, refuseRowRecorded, refuseUnrecordableRow, rowDepositSpecs, rowPaymentKey } from "#core/server/utils/bank-row-deposit";
import { isClientKey, offlineIntentId } from "#core/shared/receivables/record";
import { TRANSACTION_FIELDS, bankGate, bankOrgId, bankRefId, booksStartFrom, guardBank, refuseBank, transactionOut } from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  const viewer = await bankGate(event, orgId, "canMatchDeposits", "Recording a payment from the bank");
  await requireModule(event, orgId, "payments");
  if (!receivablesFieldsOn()) refuseRow(409, "deposits_not_available", "Deposits are not available yet in this community.");

  const rowId = String(getRouterParam(event, "id") ?? "").trim();
  if (!rowId) refuseBank(404, "not_found");
  const clientKey = isClientKey(body.clientKey) ? String(body.clientKey) : null;
  if (!clientKey) refuseRow(400, "client_key_required", "clientKey must be a UUID");
  const intentId = offlineIntentId(clientKey!);
  const depositId = depositIdFor(orgId, rowId);

  const specs: Record<string, any> = {
    ...unidentifiedReadSpecs(orgId, { clientKey }),
    ...rowDepositSpecs(orgId, depositId),
    row: { collection: "bank_transactions", fields: [...TRANSACTION_FIELDS, "unit", "vendor"], filter: { organization: { _eq: orgId }, id: { _eq: rowId } }, limit: 1 },
  };
  const { read, owners } = await readBatchWithOwners((s) => guardBank(() => readItemsBatch(s)) as Promise<Record<string, any[]>>, specs, orgId);
  refuseNotOurs(owners.offline_payment, "offline_payment");

  const row = read.row?.[0];
  const account = row ? (read.accounts ?? []).find((a: any) => a.id === bankRefId(row.account)) : null;
  if (!row || !account || account.status === "hidden") return refuseBank(404, "not_found");

  const prior = read.prior?.[0];
  if (prior && bankRefId(prior.deposit) !== depositId) refuseRow(409, "key_used", "That payment key was already used for a different payment. Reopen the form and try again.");
  const matchedHere = row.match_kind === "deposit" && bankRefId(row.deposit) === depositId;

  if (!(prior && matchedHere)) {
    refuseUnrecordableRow(row, read.rowDepositPayments ?? [], intentId, booksStartFrom(read));
    if (bankRefId(row.unit) || bankRefId(row.vendor)) {
      refuseRow(409, "name_confirmed", "This row already has a unit or vendor. Record it as theirs, or clear that first.");
    }
  }

  const answer = await recordUnidentified(event, {
    orgId,
    user: session.user,
    read,
    body: { clientKey, amount: Number(row.amount), method: body.method, reference: body.reference, receivedOn: String(row.date).slice(0, 10) },
    depositFor: depositMaker({ orgId, depositId, accountId: bankRefId(row.account)!, userId: viewer.userId, exists: !!read.rowDeposit?.[0] }),
    // Two people recording this row at once: one payment (4.12).
    dedupeKey: rowPaymentKey(rowId, read.rowDepositPayments ?? [], intentId),
    onTaken: refuseRowRecorded,
  });
  if (matchedHere) return { ...answer, depositId, transaction: transactionOut(row), matched: false };

  const transaction = await closeAndMatch({ orgId, depositId, row, account, userId: viewer.userId, user: session.user });
  return { ...answer, depositId, transaction, matched: true };
});
