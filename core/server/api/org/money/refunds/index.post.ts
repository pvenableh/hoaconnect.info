/**
 * POST /api/org/money/refunds — { orgId, transactionId, lines: [{ chargeId, cents }],
 * feeCents, reason, clientKey } (package 4.4a, docs/spec-payments-desk.md §6.4;
 * D-29, Q8).
 *
 * Asks the board to refund an online payment, in full or by line. A line is
 * what the payment put on one charge (`chargeId`), or the credit it still
 * holds (`chargeId: null`); each at most what it still holds after earlier
 * refunds, the fee at most what is left of it (refund-lines.ts
 * `planLineRefund`). Opens a `money_approvals` row of kind `refund`
 * (`transaction`, `amount` = Σ lines + fee, `reason`; the lines in `lines`)
 * and tells the approvers. Nothing goes to Stripe until the rule approves it
 * (approval-execute.ts). Guards, in order: admin → Payments → QuickBooks →
 * the payment → no other refund waiting on it (409). A replay of
 * `clientKey` answers the first.
 */
import type { RefundLineAsk } from "#core/shared/billing/refund-lines";
import { z } from "zod";
import { refuseMirroredPayment, requireOurs } from "#core/server/utils/quickbooks";
import { askedSubjectOf, REFUND_TX_FIELDS, refundAskOf } from "#core/server/utils/approval-execute";
import { planLineRefund } from "#core/shared/billing/refund-lines";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    transactionId: z.string().min(1, "Pick the payment."),
    lines: z.array(z.object({ chargeId: z.string().min(1).nullable(), cents: z.number().int().min(0) }).strict()).max(200),
    feeCents: z.number().int().min(0).default(0),
    reason: z.string({ message: "Say why." }).trim().min(1, "Say why.").max(1000),
    clientKey: z.string().min(8).max(100),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const b = parsed.data;
  const admin = await checkAdminAccess(event, b.orgId);
  if (!admin.isAdmin) throw createError({ statusCode: 403, message: "Only an administrator can ask for a refund." });
  await requireModule(event, b.orgId, "payments");
  // Refunds go back through Stripe: an online payment (spec-quickbooks-push.md §6).
  await requireOurs(b.orgId, "online_payment");
  // A refund reaches Stripe: never from the demo (spec-payments-desk §1 rule 2; 4.6).
  if (await isDemoOrg(b.orgId)) throw createError({ statusCode: 403, message: "Refunds are disabled in the demo." });
  const userId = String(session.user?.id ?? "");

  const read = await readItemsBatch({
    tx: { collection: "payment_transactions", filter: { id: { _eq: b.transactionId }, organization: { _eq: b.orgId } }, fields: [...REFUND_TX_FIELDS], limit: 1 },
    allocs: { collection: "payment_allocations", filter: { organization: { _eq: b.orgId }, transaction: { _eq: b.transactionId } }, fields: ["kind", "amount", "payment_request", "fund"], limit: -1 },
    refunds: {
      collection: "money_approvals",
      filter: { organization: { _eq: b.orgId }, kind: { _eq: "refund" }, transaction: { _eq: b.transactionId } },
      fields: ["id", "state", "lines", "requested_by", "executed_at", "execution"],
      sort: ["-date_created"],
      limit: -1,
    },
  });
  const prior = (read.refunds ?? []).find((a: any) => refundAskOf(a.lines)?.clientKey === b.clientKey);
  if (prior) return { replayed: true, approval: { id: String(prior.id), state: prior.state } };
  const tx = read.tx?.[0];
  refuseMirroredPayment(tx, null);
  if (!tx) throw createError({ statusCode: 404, message: "No such payment in this community." });
  // One refund at a time: a waiting one, or an approved one Stripe has not taken yet.
  const waiting = (read.refunds ?? []).find((a: any) => isOpen(a.state) || (a.state === "approved" && !a.executed_at));
  if (waiting) throw createError({ statusCode: 409, message: "A refund of this payment is already waiting. Decide or withdraw it first.", data: { reason: "refund_waiting", approvalId: String(waiting.id) } });

  const checked = planLineRefund({ tx: { ...tx, id: String(tx.id) }, rows: read.allocs ?? [], lines: b.lines as RefundLineAsk[], feeCents: b.feeCents, now: new Date() });
  if (checked.refusal) throw createError({ statusCode: checked.refusal.status, message: checked.refusal.message, data: { reason: checked.refusal.reason } });

  const { approval, view, replayed } = await openApproval({
    orgId: b.orgId,
    kind: "refund",
    round: 1,
    requestedBy: userId,
    excluded: [],
    reason: b.reason,
    amount: checked.plan.totalCents / 100,
    transaction: String(tx.id),
    lines: { lines: checked.plan.lines, feeCents: checked.plan.feeCents, clientKey: b.clientKey },
    clientKey: b.clientKey,
    seats: await loadCurrentSeats(b.orgId),
  });
  // Two submits at once: the database kept one approval (4.12); the other answers it.
  if (replayed) return { replayed: true, approval: { id: approval.id, state: approval.state } };
  const asked = await askedSubjectOf(b.orgId, approval);
  await notifyApprovers({ orgId: b.orgId, approval, view, asked, origin: await safeRequestOrigin(event).catch(() => null) });
  return {
    replayed: false,
    approval: { id: approval.id, state: approval.state, needed: view.needed },
    phrase: asked?.phrase ?? null,
    refund: { totalCents: checked.plan.totalCents, feeCents: checked.plan.feeCents, suggestedFeeCents: checked.plan.suggestedFeeCents, full: checked.plan.full },
  };
});
