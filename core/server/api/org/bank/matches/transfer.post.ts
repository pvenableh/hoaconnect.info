/**
 * POST /api/org/bank/matches/transfer — { orgId, outId, inId, kind?, reason? }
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
 *                    shows. `kind` says whether it was the fund's own money
 *                    (`bank_move`) or new money for it (`fund_move`): the bank
 *                    cannot say, so without it 400 `kind_needed` (K-1,
 *                    docs/plan-payments-easy.md §15)
 *   already recorded a transfer from I Moved It or proposed by hand, of the
 *                    same funds and amount (`openTransferForPair`): the rows
 *                    link to it, it keeps its kind, and no second transfer is
 *                    made. Approved already, it is done now, dated by the
 *                    bank; proposed, approval finishes it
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
import { TRANSFER_KINDS } from "#core/shared/funds/bank-move";
import { openTransferForPair } from "#core/shared/funds/sweep";
import { buildFundTransferDoneEntry } from "#core/shared/ledger/entries";
import { cents } from "#core/shared/money/charge-corrections";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { createAs } from "#core/server/utils/create-as";
import { ensureFunds, resolveFund } from "#core/server/utils/funds";
import { readFundRules, transferDoneRefusal } from "#core/server/utils/fund-rules";
import { transferRefusal } from "#core/shared/funds/florida";
import { localIsoDate } from "#core/shared/org-timezone";
import { approverNames, loadApprovals, loadCurrentSeats, loadDecisions, notifyApprovers, openApproval, supersede, transferSubject } from "#core/server/utils/money-approvals";
import { TRANSACTION_FIELDS, bankGate, bankOrgId, bankRefId, booksStartFrom, booksStartSpecs, guardBank, isUploadedRow, readBankRows, refuseBank, refuseBeforeStart, transactionOut } from "#core/server/utils/bank";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    outId: z.string().trim().min(1, "Choose the row the money left."),
    inId: z.string().trim().min(1, "Choose the row the money arrived."),
    kind: z.enum(TRANSFER_KINDS, { message: "Say what the money is." }).nullable().optional(),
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

  /** The transfer this pair is the bank's side of, if the board already recorded it. */
  async function findRecorded() {
    if (from.id === to.id) return null;
    const candidates = await readBankRows("fund_transfers", {
      filter: { ...org, from_fund: { _eq: from.id }, to_fund: { _eq: to.id }, status: { _in: ["proposed", "approved", "done"] } },
      fields: ["id", "from_fund", "to_fund", "amount", "reason", "status", "date", "date_created", "source", "kind", "approval", "reference", "from_account", "to_account"],
      limit: -1,
    });
    if (!candidates.length) return null;
    const linked = await readBankRows("bank_transactions", { filter: { ...org, transfer: { _in: candidates.map((c) => String(c.id)) } }, fields: ["id", "transfer"], limit: -1 });
    return openTransferForPair(candidates as any[], {
      outAccountId: outAccount!.id,
      inAccountId: inAccount!.id,
      fromFundId: from.id,
      toFundId: to.id,
      amountCents: inCents,
      outDate: String(out!.date),
      inDate: String(inn!.date),
      linkedTransferIds: linked.map((r) => bankRefId(r.transfer)!),
    }) as Record<string, any> | null;
  }

  async function linkRecorded(transfer: Record<string, any>) {
    const transferId = String(transfer.id);
    // Approved, it would be done now: Florida's rules and a repayment's cap first (fund-rules.ts). The rows stay free.
    if (transfer.status === "approved") {
      const stop = await transferDoneRefusal(orgId, transfer as Parameters<typeof transferDoneRefusal>[1]);
      if (stop) refuse(409, stop.reason, stop.message);
    }
    await guardBank(link(transferId));
    // Two pairs confirmed for one recorded move at once: the other keeps it.
    const holding = await readBankRows("bank_transactions", { filter: { ...org, transfer: { _eq: transferId } }, fields: ["id"], limit: -1 });
    if (holding.some((r) => r.id !== outId && r.id !== inId)) {
      const clear = { match_kind: "none", transfer: null, pair: null, matched_by: null, matched_at: null };
      for (const id of [outId, inId]) await d.request(updateItem("bank_transactions" as any, id, clear as any, { fields: ["id"] } as any));
      return refuseBank(409, "already_matched");
    }
    // Approved and now seen at the bank: done, dated by the later row. A proposed one is finished by its
    // approval, from the linked rows (`bankPairOf`); nothing is written on it, so undoing the pair leaves it as it was.
    if (transfer.status === "approved") {
      const seenAtBank = [String(out!.date), String(inn!.date)].map((x) => x.slice(0, 10)).sort()[1]!;
      await d.request(updateItem("fund_transfers" as never, transferId as never, { status: "done", date: seenAtBank } as never));
      try {
        const subject = await transferSubject(orgId, transfer);
        const approvalId = bankRefId(transfer.approval);
        const decisions = approvalId ? ((await loadDecisions([approvalId])).get(approvalId) ?? []) : [];
        const names = await namesFor(orgId, decisions.map((x) => x.decided_by));
        await writeAuditEntry(
          buildFundTransferDoneEntry({
            organizationId: orgId,
            organizationName: await orgName(orgId),
            transferId,
            from: { fundId: from.id, name: subject.fromName, kind: "", ownerVisible: subject.fromOwnerVisible },
            to: { fundId: to.id, name: subject.toName, kind: "", ownerVisible: subject.toOwnerVisible },
            amount: transfer.amount,
            reason: subject.reason,
            transferKind: subject.kind,
            approvedBy: approverNames(decisions, names),
            reference: transfer.reference ?? null,
            seenAtBank,
            actor: await ledgerActorFor(orgId, ((await requireUserSession(event)).user ?? {}) as Record<string, any>),
            occurredAt: now,
          })
        );
      } catch (e) {
        console.error("[bank-matches] transfer ledger write failed:", e);
      }
    }
    return answer(
      { ...out!, match_kind: "transfer", pair: inId, transfer: transferId, matched_by: viewer.userId, matched_at: now },
      { ...inn!, match_kind: "transfer", pair: outId, transfer: transferId, matched_by: viewer.userId, matched_at: now },
      false
    );
  }

  if (from.id === to.id) {
    await guardBank(link(null));
    return answer({ ...out, match_kind: "transfer", pair: inId, transfer: null, matched_by: viewer.userId, matched_at: now }, { ...inn, match_kind: "transfer", pair: outId, transfer: null, matched_by: viewer.userId, matched_at: now }, false);
  }

  const recorded = await findRecorded();
  if (recorded) return linkRecorded(recorded);
  const kind = parsed.data!.kind ?? refuse(400, "kind_needed", `Say whether this was ${to.name}'s own money or new money for it.`);
  // Reserve money needs its vote (core/shared/funds/florida.ts): propose it under Transfers, and this pair links to it.
  const rules = await readFundRules(orgId);
  const ruleFund = (id: string) => rules.funds.find((f) => f.id === id);
  const refusal = transferRefusal({ law: rules.law, from: ruleFund(from.id), to: ruleFund(to.id), kind, today: localIsoDate("America/New_York", new Date()) });
  if (refusal) refuse(409, refusal.reason, refusal.reason === "vote_required" ? `${refusal.message} Propose it under Transfers, then confirm this pair.` : refusal.message);

  const reason = parsed.data!.reason?.trim() || `Bank transfer from ${phrase(outAccount)} to ${phrase(inAccount)}.`;
  const row = await guardBank(() =>
    createAs(
      "fund_transfers",
      {
        organization: orgId, from_fund: from.id, to_fund: to.id, amount: inCents / 100, reason, status: "proposed", proposed_by: viewer.userId,
        source: "bank_pair", kind, from_account: outAccount.id, to_account: inAccount.id,
      },
      viewer.userId,
      { query: { fields: ["id", "from_fund", "to_fund", "amount", "reason", "status", "kind", "proposed_by", "date_created"] } }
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
  await postLedgerFor(orgId);
  return {
    out: transactionOut(afterOut),
    in: transactionOut(afterIn),
    transfer: { id: transferId, approval: opened.approval.id },
    approval: { id: opened.approval.id, state: opened.view.state, needed: opened.view.needed },
    already: false,
  };
});
