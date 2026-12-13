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
 * The deposit's id comes from the community and the row, so a row books one
 * deposit however often it is asked: after Undo Match the row is refused while
 * that deposit still holds a payment (match it to the deposit instead).
 *
 * Who: `canMatchDeposits` (admins, seats with `money:enter`, a manager with
 * `billing`), then Track, then payments, then the QuickBooks lock.
 */
import { createHash } from "node:crypto";
import { createItem, updateItem } from "@directus/sdk";
import { requireModule } from "#core/server/utils/addons";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { readBatchWithLead, refuseWhileQuickbooksLeads } from "#core/server/utils/quickbooks";
import { offlineReadSpecs, recordOffline } from "#core/server/utils/record-offline";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { BACKFILL_TX_FIELDS } from "#core/shared/funds/backfill";
import { depositTotals } from "#core/shared/receivables/deposits";
import { isClientKey, offlineIntentId } from "#core/shared/receivables/record";
import { cents } from "#core/shared/money/charge-corrections";
import {
  TRANSACTION_FIELDS, bankGate, bankOrgId, bankRefId, buildDepositMatchedEntry, guardBank, recordBankEntry, refuseBank, transactionOut,
} from "#core/server/utils/bank";

const DEPOSIT_NOTE = "Recorded from the bank feed.";

const refuse = (statusCode: 400 | 409, reason: string, message: string): never => {
  throw createError({ statusCode, statusMessage: message, data: { reason } });
};

/** A UUID made from the community and the bank row. */
function depositIdFor(orgId: string, rowId: string): string {
  const h = createHash("sha256").update(`bank-row-deposit:${orgId}:${rowId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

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
  specs.accounts = { collection: "bank_accounts", fields: ["id", "name", "mask", "status"], filter: org, limit: -1 };
  specs.rowDeposit = { collection: "payment_deposits", fields: ["id", "status"], filter: { ...org, id: { _eq: depositId } }, limit: 1 };
  specs.rowDepositPayments = { collection: "payment_transactions", fields: ["id", "status", "amount", "stripe_payment_intent_id"], filter: { ...org, deposit: { _eq: depositId } }, limit: -1 };
  const { read, lead } = await readBatchWithLead((s) => guardBank(() => readItemsBatch(s)) as Promise<Record<string, any[]>>, specs, orgId);
  if (lead) refuseWhileQuickbooksLeads();

  const row = read.row?.[0];
  const account = row ? (read.accounts ?? []).find((a: any) => a.id === bankRefId(row.account)) : null;
  if (!row || !account || account.status === "hidden") return refuseBank(404, "not_found");

  // The same request again: the payment it made is on this row's deposit.
  const prior = read.prior?.[0];
  if (prior && bankRefId(prior.deposit) !== depositId) refuse(409, "key_used", "That payment key was already used for a different payment. Reopen the form and try again.");
  const matchedHere = row.match_kind === "deposit" && bankRefId(row.deposit) === depositId;

  if (!(prior && matchedHere)) {
    if (row.removed_at) refuseBank(409, "row_removed");
    if ((row.match_kind ?? "none") !== "none") refuseBank(409, "already_matched");
    if (row.pending) refuse(409, "row_pending", "That row is still pending at the bank. Record it once it posts.");
    if (cents(row.amount) <= 0) refuse(400, "not_an_inflow", "Only money received can be recorded as a payment.");
    if (!bankRefId(row.unit)) refuse(409, "unit_not_confirmed", "Choose the unit this row is from first.");
    const others = (read.rowDepositPayments ?? []).filter((p: any) => p.stripe_payment_intent_id !== intentId);
    if (depositTotals({}, others).totalCents > 0) {
      refuse(409, "already_recorded", "This row was already recorded as a payment. Match it to that deposit instead.");
    }
  }

  const date = String(row.date).slice(0, 10);
  const accountId = bankRefId(row.account)!;
  const directus = getTypedDirectus();
  const depositFor = async () => {
    if (!read.rowDeposit?.[0]) {
      try {
        const created = { id: depositId, organization: orgId, status: "open", bank_account: accountId, opened_by: viewer.userId, notes: DEPOSIT_NOTE };
        await directus.request(createItem("payment_deposits" as never, created as never));
      } catch (e) {
        if (!isRecordNotUnique(e)) throw e;
      }
    }
    return depositId;
  };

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
  });
  if (matchedHere) return { ...answer, depositId, transaction: transactionOut(row), matched: false };

  // ── Close the deposit and match the row. A retry lands here too. ──────────
  const now = new Date().toISOString();
  await directus.request(
    updateItem("payment_deposits" as never, depositId, {
      status: "closed",
      deposit_date: date,
      bank_total: Number(row.amount),
      bank_account: accountId,
      closed_by: viewer.userId,
      closed_at: now,
    } as never),
  );
  const patch = { match_kind: "deposit", deposit: depositId, matched_by: viewer.userId, matched_at: now };
  await guardBank(() => directus.request(updateItem("bank_transactions" as never, rowId, patch as never)));
  await recordBankEntry(
    buildDepositMatchedEntry({
      organizationId: orgId,
      depositId,
      depositDate: date,
      transactionId: rowId,
      amount: cents(row.amount) / 100,
      bankDate: date,
      account: { id: accountId, name: account.name ?? null, mask: account.mask ?? null },
      actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
      occurredAt: now,
    }),
  );
  return { ...answer, depositId, transaction: transactionOut({ ...row, ...patch }), matched: true };
});
