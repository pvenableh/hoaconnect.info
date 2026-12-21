/**
 * POST /api/org/bank/transactions/:id/record-payment — a deposit row with a
 * confirmed home becomes a recorded payment (docs/spec-payments-desk.md §7.1,
 * D-31). Body `{ orgId, clientKey, memberId, method, reference?, lines?, unit? }`.
 *
 * The amount and the day received are the row's. In one route: the offline
 * payment (core/server/utils/record-offline.ts, as payments/record books it),
 * a closed one-payment deposit on the row's account, and the row's match
 * (`match_kind: deposit`). A replay of `clientKey` answers as the first, and
 * finishes what an earlier request left undone.
 *
 * The deposit and the match are core/server/utils/bank-row-deposit.ts.
 *
 * `noticeId?` (docs/spec-payment-options.md §5): the household's "I've sent
 * it" notice, matched after booking (core/server/utils/record-notice.ts);
 * another household's is a 400 before anything is booked. Without it, the one
 * open notice that fits the row is matched. One bank row records once: a
 * second record of the row is refused (`already_recorded`) whatever notice it
 * names.
 *
 * Who: `canMatchDeposits` (admins, seats with `money:enter`, a manager with
 * `billing`), then Track, then payments, then the QuickBooks lock.
 */
import { requireModule } from "#core/server/utils/addons";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { readBatchWithOwners, refuseNotOurs } from "#core/server/utils/quickbooks";
import { offlineReadSpecs, recordOffline } from "#core/server/utils/record-offline";
import { closeAndMatch, depositIdFor, depositMaker, refuseRow as refuse, refuseRowRecorded, refuseUnrecordableRow, rowDepositSpecs, rowPaymentKey } from "#core/server/utils/bank-row-deposit";
import { bookedCents, checkPickedNotice, noticeReadSpecs, settleNotice } from "#core/server/utils/record-notice";
import { BACKFILL_TX_FIELDS } from "#core/shared/funds/backfill";
import { isClientKey, offlineIntentId } from "#core/shared/receivables/record";
import { TRANSACTION_FIELDS, bankGate, bankOrgId, bankRefId, booksStartFrom, guardBank, refuseBank, transactionOut } from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  const viewer = await bankGate(event, orgId, "canMatchDeposits", "Recording a payment from the bank");
  await requireModule(event, orgId, "payments");
  if (!receivablesFieldsOn()) refuse(409, "deposits_not_available", "Deposits are not available yet in this community.");

  const rowId = String(getRouterParam(event, "id") ?? "").trim();
  if (!rowId) refuseBank(404, "not_found");
  const memberId = String(body.memberId ?? "").trim();
  if (body.lines != null && !Array.isArray(body.lines)) refuse(400, "bad_lines", "lines must be a list");
  const clientKey = isClientKey(body.clientKey) ? String(body.clientKey) : null;
  if (!clientKey) refuse(400, "client_key_required", "clientKey must be a UUID");
  const intentId = offlineIntentId(clientKey!);
  const depositId = depositIdFor(orgId, rowId);

  const org = { organization: { _eq: orgId } };
  const specs = offlineReadSpecs(orgId, { memberId, lines: body.lines, clientKey });
  specs.prior = { collection: "payment_transactions", fields: [...BACKFILL_TX_FIELDS, "deposit"], filter: { ...org, stripe_payment_intent_id: { _eq: intentId } }, limit: 1 };
  specs.row = { collection: "bank_transactions", fields: [...TRANSACTION_FIELDS, "unit"], filter: { ...org, id: { _eq: rowId } }, limit: 1 };
  Object.assign(specs, rowDepositSpecs(orgId, depositId), noticeReadSpecs(orgId, { memberId, noticeId: body.noticeId }));
  const { read, owners } = await readBatchWithOwners((s) => guardBank(() => readItemsBatch(s)) as Promise<Record<string, any[]>>, specs, orgId);
  refuseNotOurs(owners.offline_payment, "offline_payment");

  const row = read.row?.[0];
  const account = row ? (read.accounts ?? []).find((a: any) => a.id === bankRefId(row.account)) : null;
  if (!row || !account || account.status === "hidden") return refuseBank(404, "not_found");

  // The same request again: the payment it made is on this row's deposit.
  const prior = read.prior?.[0];
  if (prior && bankRefId(prior.deposit) !== depositId) refuse(409, "key_used", "That payment key was already used for a different payment. Reopen the form and try again.");
  const matchedHere = row.match_kind === "deposit" && bankRefId(row.deposit) === depositId;

  if (!(prior && matchedHere)) {
    refuseUnrecordableRow(row, read.rowDepositPayments ?? [], intentId, booksStartFrom(read));
    if (!bankRefId(row.unit)) refuse(409, "unit_not_confirmed", "Choose the unit this row is from first.");
  }

  checkPickedNotice(read, { memberId, noticeId: body.noticeId });
  const date = String(row.date).slice(0, 10);
  const accountId = bankRefId(row.account)!;
  const depositFor = depositMaker({ orgId, depositId, accountId, userId: viewer.userId, exists: !!read.rowDeposit?.[0] });

  const answer = await recordOffline(event, {
    orgId,
    user: session.user,
    read,
    body: {
      memberId,
      clientKey,
      amount: Number(row.amount),
      method: body.method,
      reference: body.reference,
      receivedOn: date,
      lines: body.lines,
      unit: body.unit,
    },
    depositFor,
    // Two people recording this row at once: one payment (4.12).
    dedupeKey: rowPaymentKey(rowId, read.rowDepositPayments ?? [], intentId),
    onTaken: refuseRowRecorded,
  });
  const notice = await settleNotice(read, {
    memberId, noticeId: body.noticeId, transactionId: answer.transactionId, cents: bookedCents(row.amount), day: date, userId: viewer.userId,
  });
  if (matchedHere) return { ...answer, ...notice, depositId, transaction: transactionOut(row), matched: false };

  const transaction = await closeAndMatch({ orgId, depositId, row, account, userId: viewer.userId, user: session.user });
  return { ...answer, ...notice, depositId, transaction, matched: true };
});
