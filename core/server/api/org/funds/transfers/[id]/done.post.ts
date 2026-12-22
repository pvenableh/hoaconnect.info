/**
 * POST /api/org/funds/transfers/[id]/done — { orgId, date?, reference? }
 * (docs/spec-funds.md §4): the approved transfer happened at the bank. The
 * transfer becomes `done` with its date (today when none) and bank reference,
 * and from then it counts in both funds' balances (a bank move settles what one
 * holds for the other instead). canMoveFunds.
 *
 * Only an approved transfer: proposed, rejected, void or already done is 409,
 * and so is one whose fund has been closed since. Writes `fund_transfer_done`
 * (owners when both funds are owner-visible, else the board), naming who
 * approved it. A Ledger failure is logged and reported as `recorded: false`.
 * With PAYMENT_OPTIONS=1, one Florida's reserve rules now refuse (no vote, SIRS
 * money) or a repayment past what is left of its loan is 409 (fund-rules.ts).
 */
import { updateItems } from "@directus/sdk";
import { z } from "zod";
import { buildFundTransferDoneEntry } from "#core/shared/ledger/entries";
import { transferSubject } from "#core/server/utils/money-approvals";
import { transferDoneRefusal } from "#core/server/utils/fund-rules";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    date: z.string().date("Use a date like 2026-12-01.").nullable().optional(),
    reference: z.string().trim().max(80, "Keep the reference to 80 characters.").nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId } = parsed.data;
  const viewer = await requireFundMove(event, orgId);
  await requireModule(event, orgId, "funds");
  const transfer = await loadTransfer(orgId, String(getRouterParam(event, "id") || ""));
  if (transfer.status !== "approved") {
    throw createError({
      statusCode: 409,
      message: transfer.status === "done" ? "This transfer is already recorded." : "Only an approved transfer can be recorded done.",
    });
  }
  // Florida's reserve rules and a repayment's cap, again: it may predate them (fund-rules.ts).
  const stop = await transferDoneRefusal(orgId, transfer);
  if (stop) throw createError({ statusCode: 409, message: stop.message, data: { reason: stop.reason } });
  const subject = await transferSubject(orgId, transfer);
  const funds = await ensureFunds(orgId);
  for (const id of [String(transfer.from_fund?.id ?? transfer.from_fund), String(transfer.to_fund?.id ?? transfer.to_fund)]) {
    const fund = funds.find((f) => f.id === id);
    if (!fund || fund.status === "closed") throw createError({ statusCode: 409, message: `The ${fund?.name ?? "fund"} fund is closed, so this transfer can't be recorded.` });
  }

  const now = new Date().toISOString();
  const date = parsed.data.date || now.slice(0, 10);
  const reference = parsed.data.reference || null;
  // Only while it is still approved: a double click or a withdrawal meanwhile records nothing twice.
  const changed = (await getTypedDirectus().request(
    updateItems(
      "fund_transfers" as never,
      { filter: { organization: { _eq: orgId }, id: { _eq: transfer.id }, status: { _eq: "approved" } }, limit: 1 } as never,
      { status: "done", date, reference, done_by: viewer.userId } as never,
      { fields: ["id"] } as never
    )
  )) as unknown[] | null;
  if (Array.isArray(changed) && !changed.length) throw createError({ statusCode: 409, message: "This transfer has changed. Load the page again." });
  await postLedgerFor(orgId);

  const approvalId = transfer.approval ? String(transfer.approval?.id ?? transfer.approval) : null;
  const decisions = approvalId ? (await loadDecisions([approvalId])).get(approvalId) ?? [] : [];
  const names = await namesFor(orgId, decisions.map((d) => d.decided_by));
  const entry = buildFundTransferDoneEntry({
    organizationId: orgId,
    organizationName: await orgName(orgId),
    transferId: String(transfer.id),
    from: { fundId: String(transfer.from_fund?.id ?? transfer.from_fund), name: subject.fromName, kind: "", ownerVisible: subject.fromOwnerVisible },
    to: { fundId: String(transfer.to_fund?.id ?? transfer.to_fund), name: subject.toName, kind: "", ownerVisible: subject.toOwnerVisible },
    amount: transfer.amount,
    reason: subject.reason,
    transferKind: subject.kind,
    approvedBy: approverNames(decisions, names),
    reference,
    actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
    occurredAt: now,
  });
  let recorded = false;
  try {
    await writeAuditEntry(entry);
    recorded = true;
  } catch (e) {
    console.error("[fund-transfers] ledger write failed:", e);
  }
  return { transfer: { id: transfer.id, status: "done", date, reference }, recorded };
});
