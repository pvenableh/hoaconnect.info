/**
 * The one-payment deposit a bank row becomes (docs/spec-payments-desk.md §7.1):
 * Record as Payment and Record as Unidentified (§18.1) both make it, close it
 * and match the row the same way.
 *
 * The deposit's id comes from the community and the row, so a row books one
 * deposit however often it is asked: after Undo Match the row is refused while
 * that deposit still holds a payment (match it to the deposit instead).
 */
import { createHash } from "node:crypto";
import { createItem, updateItem } from "@directus/sdk";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { bankRowPaymentKey, isRecordNotUnique } from "#core/shared/funds/dedupe";
import { depositTotals } from "#core/shared/receivables/deposits";
import { cents } from "#core/shared/money/charge-corrections";
import { bankRefId, booksStartSpecs, buildDepositMatchedEntry, guardBank, recordBankEntry, refuseBank, requireAfterStart, transactionOut } from "#core/server/utils/bank";

const DEPOSIT_NOTE = "Recorded from the bank feed.";

export const refuseRow = (statusCode: 400 | 409, reason: string, message: string): never => {
  throw createError({ statusCode, statusMessage: message, data: { reason } });
};

/** A UUID made from the community and the bank row. */
export function depositIdFor(orgId: string, rowId: string): string {
  const h = createHash("sha256").update(`bank-row-deposit:${orgId}:${rowId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The reads about the row's own deposit, and the books' start (rule 3). */
export function rowDepositSpecs(orgId: string, depositId: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...booksStartSpecs(orgId),
    accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "status"], filter: org, limit: -1 },
    rowDeposit: { collection: "payment_deposits", fields: ["id", "status"], filter: { ...org, id: { _eq: depositId } }, limit: 1 },
    rowDepositPayments: { collection: "payment_transactions", fields: ["id", "status", "amount", "stripe_payment_intent_id"], filter: { ...org, deposit: { _eq: depositId } }, limit: -1 },
  };
}

/**
 * Refuses a row that cannot become a payment now; `intentId` is this request's
 * own. A row from before the books' `start` (or from an uploaded statement) is
 * the Past Years worksheet's, never a live payment (spec-past-books rule 3).
 */
export function refuseUnrecordableRow(row: Record<string, any>, rowDepositPayments: any[], intentId: string, start: string | null): void {
  requireAfterStart([row], start);
  if (row.removed_at) refuseBank(409, "row_removed");
  if ((row.match_kind ?? "none") !== "none") refuseBank(409, "already_matched");
  if (row.pending) refuseRow(409, "row_pending", "That row is still pending at the bank. Record it once it posts.");
  if (cents(row.amount) <= 0) refuseRow(400, "not_an_inflow", "Only money received can be recorded as a payment.");
  const others = rowDepositPayments.filter((p: any) => p.stripe_payment_intent_id !== intentId);
  if (depositTotals({}, others).totalCents > 0) refuseRowRecorded();
}

/**
 * The replay key of the payment a row becomes (4.12): two people recording the
 * row at once read the same payments on its deposit, so they compute one key
 * and the database keeps one payment.
 */
export function rowPaymentKey(rowId: string, rowDepositPayments: any[], intentId: string): string {
  return bankRowPaymentKey(rowId, rowDepositPayments.filter((p: any) => p.stripe_payment_intent_id !== intentId).length + 1);
}

/** The answer to the second of two people recording one row at once. */
export const refuseRowRecorded = (): never =>
  refuseRow(409, "already_recorded", "This row was already recorded as a payment. Match it to that deposit instead.");

/** Makes the row's deposit, open, unless it is there. */
export function depositMaker(input: { orgId: string; depositId: string; accountId: string; userId: string; exists: boolean }) {
  return async () => {
    const { orgId, depositId, accountId, userId } = input;
    if (!input.exists) {
      try {
        const created = { id: depositId, organization: orgId, status: "open", bank_account: accountId, opened_by: userId, notes: DEPOSIT_NOTE };
        await getTypedDirectus().request(createItem("payment_deposits" as never, created as never));
      } catch (e) {
        if (!isRecordNotUnique(e)) throw e;
      }
    }
    return depositId;
  };
}

/** Close the deposit, match the row and write the Ledger line. A retry lands here too. */
export async function closeAndMatch(input: {
  orgId: string;
  depositId: string;
  row: Record<string, any>;
  account: Record<string, any>;
  userId: string;
  user: unknown;
}) {
  const { orgId, depositId, row, account, userId } = input;
  const directus = getTypedDirectus();
  const date = String(row.date).slice(0, 10);
  const accountId = bankRefId(row.account)!;
  const rowId = String(row.id);
  const now = new Date().toISOString();
  await directus.request(
    updateItem("payment_deposits" as never, depositId, {
      status: "closed",
      deposit_date: date,
      bank_total: Number(row.amount),
      bank_account: accountId,
      closed_by: userId,
      closed_at: now,
    } as never),
  );
  const patch = { match_kind: "deposit", deposit: depositId, matched_by: userId, matched_at: now };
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
      actor: await ledgerActorFor(orgId, (input.user ?? {}) as Record<string, any>),
      occurredAt: now,
    }),
  );
  await postLedgerFor(orgId);
  return transactionOut({ ...row, ...patch });
}
