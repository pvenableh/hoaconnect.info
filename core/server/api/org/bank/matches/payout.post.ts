/**
 * POST /api/org/bank/matches/payout — { orgId, transactionId, payoutId }
 * (docs/spec-payments-desk.md §7.3): this feed row is that Stripe payout.
 *
 * The row is on a shown account and is one of the payout's candidates
 * (`payoutCandidates`: unmatched, posted, the same amount, the right account
 * and days). The row gets `match_kind: payout` and `payout`, the payout gets
 * `bank_transaction` (and `bank_account` when it had none), and
 * `payout_matched` goes to the Ledger (board). The same match sent again
 * answers as the first did and writes nothing; a second row matched to the
 * same payout at the same moment is refused (`payout_key` is unique, 4.12).
 *
 * A row from before the books' start, or from an uploaded statement, is
 * refused (409 `before_start`, spec-past-books rule 3).
 *
 * Who: `canMatchDeposits`, then the Track module; 409 before the bank schema.
 */
import { updateItem } from "@directus/sdk";
import { payoutCandidates } from "#core/shared/bank/payout-match";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import {
  TRANSACTION_FIELDS, bankGate, bankOrgId, bankRefId, booksStartFrom, booksStartSpecs, buildPayoutMatchedEntry, guardBank, recordBankEntry, refuseBank, requireAfterStart, transactionOut,
} from "#core/server/utils/bank";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId);
  const viewer = await bankGate(event, orgId, "canMatchDeposits", "Matching a payout");
  const transactionId = typeof raw?.transactionId === "string" ? raw.transactionId.trim() : "";
  const payoutId = typeof raw?.payoutId === "string" ? raw.payoutId.trim() : "";
  if (!transactionId || !payoutId) refuseBank(400, "nothing_to_change");

  const org = { organization: { _eq: orgId } };
  const read = (await guardBank(() =>
    readItemsBatch({
      row: { collection: "bank_transactions", fields: [...TRANSACTION_FIELDS], filter: { ...org, id: { _eq: transactionId } }, limit: 1 },
      payout: {
        collection: "stripe_payouts",
        fields: ["id", "stripe_payout_id", "amount", "status", "arrival_date", "bank_account"],
        filter: { ...org, id: { _eq: payoutId } },
        limit: 1,
      },
      found: { collection: "bank_transactions", fields: ["id"], filter: { ...org, match_kind: { _eq: "payout" }, payout: { _eq: payoutId } }, limit: -1 },
      accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "status", "receives_payments"], filter: org, limit: -1 },
      ...booksStartSpecs(orgId),
    } as any),
  )) as Record<string, any[]>;

  const row = read.row?.[0];
  const account = row ? (read.accounts ?? []).find((a) => a.id === bankRefId(row.account)) : null;
  const payout = read.payout?.[0];
  if (!row || !account || account.status === "hidden" || !payout) return refuseBank(404, "not_found");

  if (row.match_kind === "payout" && bankRefId(row.payout) === payoutId) return { transaction: transactionOut(row), recorded: false, already: true };
  requireAfterStart([row], booksStartFrom(read));
  if (row.removed_at) refuseBank(409, "row_removed");
  if ((row.match_kind ?? "none") !== "none") refuseBank(409, "already_matched");
  if ((read.found ?? []).some((r) => r.id !== transactionId)) refuseBank(409, "payout_taken");
  const receiving = (read.accounts ?? []).filter((a) => a.receives_payments).map((a) => String(a.id));
  if (!payoutCandidates(payout, [row as never], receiving).length) refuseBank(400, "payout_not_candidate");

  const now = new Date().toISOString();
  const accountId = bankRefId(row.account)!;
  const patch = { match_kind: "payout", payout: payoutId, matched_by: viewer.userId, matched_at: now };
  const d = getTypedDirectus();
  // `payout_key` is unique (4.12): two rows matched to one payout at once, the second is refused.
  await guardBank(() => d.request(updateItem("bank_transactions" as any, transactionId, { ...patch, payout_key: payoutId } as any, { fields: ["id"] } as any))).catch((e) => {
    if (isRecordNotUnique(e)) refuseBank(409, "payout_taken");
    throw e;
  });
  await d.request(
    updateItem("stripe_payouts" as any, payoutId, { bank_transaction: transactionId, ...(bankRefId(payout.bank_account) ? {} : { bank_account: accountId }) } as any),
  );

  const recorded = await recordBankEntry(
    buildPayoutMatchedEntry({
      organizationId: orgId,
      payoutId,
      stripePayoutId: payout.stripe_payout_id ?? null,
      transactionId,
      amount: Number(row.amount),
      bankDate: String(row.date).slice(0, 10),
      account: { id: accountId, name: account.name ?? null, mask: account.mask ?? null },
      actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
      occurredAt: now,
    }),
  );
  await postLedgerSafely(orgId);
  return { transaction: transactionOut({ ...row, ...patch }), recorded, already: false };
});
