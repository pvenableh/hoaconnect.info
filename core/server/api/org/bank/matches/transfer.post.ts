/**
 * POST /api/org/bank/matches/transfer — { orgId, outId, inId, reason? }
 * (docs/spec-bank-accounts.md §4, Decided 4): these two feed rows are one
 * transfer between the community's own accounts.
 *
 * The rows are this community's, posted, not removed, unmatched, on two
 * different shown accounts, and equal and opposite (`outId` the outflow).
 *
 *   different funds  the money moved between funds at the bank: a
 *                    `fund_transfers` row (`source: bank_pair`, the two
 *                    accounts, the amount, `proposed`) and its `transfer`
 *                    approval under the same rule as any transfer (whoever
 *                    confirms cannot decide it). Approved, it is done at once,
 *                    dated by the bank (money-approvals settleTransfer). The
 *                    approvers are told. `reason` defaults to what the bank
 *                    shows.
 *   same fund        the rows are paired; no transfer, no approval
 *
 * Both rows get `match_kind: transfer`, `pair` (each other) and `transfer`.
 * The same pair sent again (a double click) answers as the first did and
 * writes nothing; should two confirms race, the one whose rows lost voids its
 * transfer and answers the winner's. An uploaded statement row, or a pair
 * across the books' start, is refused (409 `before_start`, spec-past-books
 * rule 3); two feed rows both before the start may pair. Who: `canMatch`, then the Track module;
 * 409 before the bank schema. A fund that has been closed is refused (400).
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { cents } from "#core/shared/money/charge-corrections";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { createAs } from "#core/server/utils/create-as";
import { ensureFunds, resolveFund } from "#core/server/utils/funds";
import { loadApprovals, loadCurrentSeats, notifyApprovers, openApproval, supersede, transferSubject } from "#core/server/utils/money-approvals";
import { TRANSACTION_FIELDS, bankGate, bankOrgId, bankRefId, booksStartFrom, booksStartSpecs, guardBank, isUploadedRow, readBankRows, refuseBank, refuseBeforeStart, transactionOut } from "#core/server/utils/bank";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    outId: z.string().trim().min(1, "Choose the row the money left."),
    inId: z.string().trim().min(1, "Choose the row the money arrived."),
    reason: z.string().trim().max(1000, "Keep the reason to 1000 characters.").nullable().optional(),
  })
  .strict();

const refuse = (statusCode: 400 | 409, reason: string, message: string): never => {
  throw createError({ statusCode, statusMessage: message, data: { reason } });
};

const phrase = (a: Record<string, any>) => `${a.name?.trim() || "Account"}${a.mask ? ` ••${a.mask}` : ""}`;

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId);
  const viewer = await bankGate(event, orgId, "canMatch", "Confirming a transfer");
  const parsed = body.safeParse(raw);
  if (!parsed.success) refuse(400, "bad_pair", parsed.error!.issues[0]?.message ?? "Check the form.");
  const { outId, inId } = parsed.data!;
  if (outId === inId) refuse(400, "bad_pair", "Choose two different rows.");

  const org = { organization: { _eq: orgId } };
  const read = (await guardBank(() =>
    readItemsBatch({
      rows: { collection: "bank_transactions", fields: [...TRANSACTION_FIELDS], filter: { ...org, id: { _in: [outId, inId] } }, limit: 2 },
      accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "fund", "status"], filter: org, limit: -1 },
      ...booksStartSpecs(orgId),
    } as any)
  )) as Record<string, any[]>;
  const out = read.rows?.find((r) => r.id === outId);
  const inn = read.rows?.find((r) => r.id === inId);
  const accountOf = (r: Record<string, any> | undefined) => (r ? (read.accounts ?? []).find((a) => a.id === bankRefId(r.account) && a.status !== "hidden") : undefined);
  const outAccount = accountOf(out);
  const inAccount = accountOf(inn);
  if (!out || !inn || !outAccount || !inAccount) return refuseBank(404, "not_found");

  const answer = async (o: Record<string, any>, i: Record<string, any>, already: boolean) => {
    const transferId = bankRefId(o.transfer);
    const [approval] = transferId ? await loadApprovals(orgId, { transfer: { _eq: transferId }, kind: { _eq: "transfer" } }) : [];
    return {
      out: transactionOut(o),
      in: transactionOut(i),
      transfer: transferId ? { id: transferId, approval: approval?.id ?? null } : null,
      approval: approval ? { id: approval.id, state: approval.state, needed: approval.needed } : null,
      already,
    };
  };

  // A double click: the pair confirmed already answers as it did.
  if (out.match_kind === "transfer" && inn.match_kind === "transfer" && bankRefId(out.pair) === inId && bankRefId(inn.pair) === outId) {
    return answer(out, inn, true);
  }
  const start = booksStartFrom(read);
  const uploaded = [out, inn].filter(isUploadedRow);
  if (uploaded.length) refuseBeforeStart(start, uploaded.map((r) => String(r.id)));
  const before = (r: Record<string, any>) => !!start && String(r.date).slice(0, 10) < start;
  if (before(out) !== before(inn)) refuseBeforeStart(start, [out, inn].filter(before).map((r) => String(r.id)));
  if (out.removed_at || inn.removed_at) refuseBank(409, "row_removed");
  if ((out.match_kind ?? "none") !== "none" || (inn.match_kind ?? "none") !== "none") refuseBank(409, "already_matched");
  if (out.pending || inn.pending) refuse(409, "row_pending", "A row is still pending at the bank. Confirm the pair once both post.");
  const outCents = cents(out.amount);
  const inCents = cents(inn.amount);
  if (outCents >= 0 || inCents <= 0 || inCents !== -outCents) refuse(400, "bad_pair", "A transfer is one row out and one row in, of the same amount.");
  if (outAccount.id === inAccount.id) refuse(400, "bad_pair", "A transfer moves money between two accounts.");

  const funds = await ensureFunds(orgId);
  const from = await resolveFund(orgId, bankRefId(outAccount.fund), funds);
  const to = await resolveFund(orgId, bankRefId(inAccount.fund), funds);
  const now = new Date().toISOString();
  const d = getTypedDirectus();
  const link = (transfer: string | null) => async () => {
    await d.request(updateItem("bank_transactions" as any, outId, { match_kind: "transfer", transfer, pair: inId, matched_by: viewer.userId, matched_at: now } as any, { fields: ["id"] } as any));
    await d.request(updateItem("bank_transactions" as any, inId, { match_kind: "transfer", transfer, pair: outId, matched_by: viewer.userId, matched_at: now } as any, { fields: ["id"] } as any));
  };

  if (from.id === to.id) {
    await guardBank(link(null));
    return answer({ ...out, match_kind: "transfer", pair: inId, transfer: null, matched_by: viewer.userId, matched_at: now }, { ...inn, match_kind: "transfer", pair: outId, transfer: null, matched_by: viewer.userId, matched_at: now }, false);
  }

  const reason = parsed.data!.reason?.trim() || `Bank transfer from ${phrase(outAccount)} to ${phrase(inAccount)}.`;
  const row = await guardBank(() =>
    createAs(
      "fund_transfers",
      {
        organization: orgId, from_fund: from.id, to_fund: to.id, amount: inCents / 100, reason, status: "proposed", proposed_by: viewer.userId,
        source: "bank_pair", from_account: outAccount.id, to_account: inAccount.id,
      },
      viewer.userId,
      { query: { fields: ["id", "from_fund", "to_fund", "amount", "reason", "status", "proposed_by", "date_created"] } }
    )
  );
  const transferId = String(row.id);
  const voidIt = () => d.request(updateItem("fund_transfers" as never, transferId as never, { status: "void" } as never)).catch(() => null);

  const seats = await loadCurrentSeats(orgId);
  let opened;
  try {
    opened = await openApproval({ orgId, kind: "transfer", transfer: transferId, round: 1, requestedBy: viewer.userId, excluded: [], reason, seats });
    await d.request(updateItem("fund_transfers" as never, transferId as never, { approval: opened.approval.id } as never));
    await guardBank(link(transferId));
  } catch (e) {
    // A transfer nobody can decide, or whose rows were not linked, must not sit proposed.
    await voidIt();
    if (opened) await supersede(opened.approval, now).catch(() => null);
    throw e;
  }

  // Two confirms at once: the rows hold the last writer's transfer. The other voids its own.
  const after = await readBankRows("bank_transactions", { filter: { ...org, id: { _in: [outId, inId] } }, fields: [...TRANSACTION_FIELDS], limit: 2 });
  const afterOut = after.find((r) => r.id === outId);
  const afterIn = after.find((r) => r.id === inId);
  if (!afterOut || !afterIn || bankRefId(afterOut.transfer) !== transferId || bankRefId(afterIn.transfer) !== transferId) {
    await voidIt();
    await supersede(opened.approval, now).catch(() => null);
    if (afterOut && afterIn) return answer(afterOut, afterIn, true);
    return refuseBank(409, "already_matched");
  }

  await notifyApprovers({
    orgId,
    approval: opened.approval,
    view: opened.view,
    transfer: await transferSubject(orgId, row),
    origin: await safeRequestOrigin(event).catch(() => null),
  });
  return {
    out: transactionOut(afterOut),
    in: transactionOut(afterIn),
    transfer: { id: transferId, approval: opened.approval.id },
    approval: { id: opened.approval.id, state: opened.view.state, needed: opened.view.needed },
    already: false,
  };
});
