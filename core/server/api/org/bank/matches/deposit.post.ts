/**
 * POST /api/org/bank/matches/deposit — { orgId, transactionId, depositId }
 * (docs/spec-bank-accounts.md §4): this feed row is that closed deposit.
 *
 * The row is an inflow, posted, not removed, not matched, on a shown account;
 * the deposit is this community's, closed, and not found on another row. Its
 * amount equals the deposit's bank total or its payments total (a person
 * confirms; nothing is forced), and when the deposit already names an account
 * the row is on it. The row gets `deposit`, the deposit gets `bank_account`
 * when it has none, and `deposit_matched` goes to the Ledger (board; never a
 * household). The same match sent again (a double click) answers as the first
 * did and writes nothing.
 *
 * Past rows (spec-past-books rule 3): an uploaded statement row is refused
 * (409 `before_start`); a feed row dated before the books' start may match
 * only a deposit dated before the start (cleared checks, §21.7).
 *
 * Who: `canMatchDeposits` (admins, seats with `money:enter`, a manager with
 * `billing`), then the Track module. 409 before the bank schema, and while
 * deposits are not on (RECEIVABLES_FIELDS).
 */
import { updateItem } from "@directus/sdk";
import { cents } from "#core/shared/money/charge-corrections";
import { depositTotals } from "#core/shared/receivables/deposits";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import {
  TRANSACTION_FIELDS, bankGate, bankOrgId, bankRefId, booksStartFrom, booksStartSpecs, buildDepositMatchedEntry, guardBank, isUploadedRow, recordBankEntry, refuseBank, refuseBeforeStart, transactionOut,
} from "#core/server/utils/bank";

const refuse = (statusCode: 400 | 404 | 409, reason: string, message: string): never => {
  throw createError({ statusCode, statusMessage: message, data: { reason } });
};

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId);
  const viewer = await bankGate(event, orgId, "canMatchDeposits", "Matching a deposit");
  if (!receivablesFieldsOn()) refuse(409, "deposits_not_available", "Deposits are not available yet in this community.");
  const transactionId = typeof raw?.transactionId === "string" ? raw.transactionId.trim() : "";
  const depositId = typeof raw?.depositId === "string" ? raw.depositId.trim() : "";
  if (!transactionId || !depositId) refuse(400, "bad_match", "Choose a bank row and a deposit.");

  const org = { organization: { _eq: orgId } };
  const read = (await guardBank(() =>
    readItemsBatch({
      row: { collection: "bank_transactions", fields: [...TRANSACTION_FIELDS], filter: { ...org, id: { _eq: transactionId } }, limit: 1 },
      deposit: { collection: "payment_deposits", fields: ["id", "status", "deposit_date", "bank_total", "bank_account"], filter: { ...org, id: { _eq: depositId } }, limit: 1 },
      payments: { collection: "payment_transactions", fields: ["id", "status", "amount", "deposit"], filter: { ...org, deposit: { _eq: depositId } }, limit: -1 },
      found: { collection: "bank_transactions", fields: ["id"], filter: { ...org, deposit: { _eq: depositId }, match_kind: { _eq: "deposit" } }, limit: -1 },
      accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "status"], filter: org, limit: -1 },
      ...booksStartSpecs(orgId),
    } as any)
  )) as Record<string, any[]>;

  const row = read.row?.[0];
  const account = row ? (read.accounts ?? []).find((a) => a.id === bankRefId(row.account)) : null;
  if (!row || !account || account.status === "hidden") return refuseBank(404, "not_found");
  const deposit = read.deposit?.[0];
  if (!deposit) refuse(404, "deposit_not_found", "No such deposit in this community.");

  // A double click: the same match again answers as the first did.
  if (row.match_kind === "deposit" && bankRefId(row.deposit) === depositId) {
    return { transaction: transactionOut(row), deposit: { id: depositId, bank_account: bankRefId(deposit.bank_account) }, recorded: false, already: true };
  }
  const start = booksStartFrom(read);
  if (isUploadedRow(row)) refuseBeforeStart(start, [transactionId]);
  const depositDay = deposit.deposit_date ? String(deposit.deposit_date).slice(0, 10) : null;
  if (start && String(row.date).slice(0, 10) < start && (!depositDay || depositDay >= start)) refuseBeforeStart(start, [transactionId]);
  if (row.removed_at) refuseBank(409, "row_removed");
  if ((row.match_kind ?? "none") !== "none") refuseBank(409, "already_matched");
  if (row.pending) refuse(409, "row_pending", "That row is still pending at the bank. Match it once it posts.");
  if (deposit.status !== "closed") refuse(409, "deposit_open", "Only a closed deposit can be found at the bank.");
  if ((read.found ?? []).some((r) => r.id !== transactionId)) refuse(409, "deposit_taken", "That deposit is matched to another bank row.");
  const accountId = bankRefId(row.account)!;
  const onAccount = bankRefId(deposit.bank_account);
  if (onAccount && onAccount !== accountId) refuse(400, "wrong_account", "That deposit went to another account.");
  const rowCents = cents(row.amount);
  const totals = depositTotals(deposit, read.payments ?? []);
  if (rowCents <= 0 || (rowCents !== totals.bankCents && rowCents !== totals.totalCents)) {
    refuse(400, "amount_differs", "The bank row's amount is not the deposit's bank total or payments total.");
  }

  const now = new Date().toISOString();
  const patch = { match_kind: "deposit", deposit: depositId, matched_by: viewer.userId, matched_at: now };
  const d = getTypedDirectus();
  await guardBank(() => d.request(updateItem("bank_transactions" as any, transactionId, patch as any, { fields: ["id"] } as any)));
  if (!onAccount) await guardBank(() => d.request(updateItem("payment_deposits" as any, depositId, { bank_account: accountId } as any, { fields: ["id"] } as any)));

  const recorded = await recordBankEntry(
    buildDepositMatchedEntry({
      organizationId: orgId,
      depositId,
      depositDate: deposit.deposit_date ? String(deposit.deposit_date).slice(0, 10) : null,
      transactionId,
      amount: rowCents / 100,
      bankDate: String(row.date).slice(0, 10),
      account: { id: accountId, name: account.name ?? null, mask: account.mask ?? null },
      actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
      occurredAt: now,
    })
  );
  await postLedgerFor(orgId);
  return { transaction: transactionOut({ ...row, ...patch }), deposit: { id: depositId, bank_account: onAccount ?? accountId }, recorded, already: false };
});
