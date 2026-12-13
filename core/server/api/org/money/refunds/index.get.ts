/**
 * GET /api/org/money/refunds?orgId=&transactionId= — what one payment can still
 * be refunded, for the refund sheet (docs/spec-payments-desk.md §6.4): its
 * lines with what each still holds, the processing fee left, and why it can't
 * be refunded when it can't. Writes nothing. Guards: admin → Payments.
 */
import { feeRefundedOf, heldLines, refundableRefusal } from "#core/shared/billing/refund-lines";
import { REFUND_TX_FIELDS } from "#core/server/utils/approval-execute";

const cents = (v: unknown) => Math.round((Number(v) || 0) * 100);

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId || "");
  const transactionId = String(q.transactionId || "");
  if (!orgId || !transactionId) throw createError({ statusCode: 400, message: "orgId and transactionId are required" });
  const admin = await checkAdminAccess(event, orgId);
  if (!admin.isAdmin) throw createError({ statusCode: 403, message: "Only an administrator can ask for a refund." });
  await requireModule(event, orgId, "payments");

  const org = { organization: { _eq: orgId } };
  const read = await readItemsBatch({
    tx: {
      collection: "payment_transactions",
      filter: { id: { _eq: transactionId }, ...org },
      fields: [...REFUND_TX_FIELDS, "stripe_fee", "member.first_name", "member.last_name"],
      limit: 1,
    },
    allocs: {
      collection: "payment_allocations",
      filter: { ...org, transaction: { _eq: transactionId } },
      fields: ["kind", "amount", "fund.id", "fund.name", "payment_request.id", "payment_request.title"],
      limit: -1,
    },
    refunds: { collection: "money_approvals", filter: { ...org, kind: { _eq: "refund" }, transaction: { _eq: transactionId } }, fields: ["id", "state", "executed_at"], limit: -1 },
  });
  const tx = read.tx?.[0] as any;
  if (!tx) throw createError({ statusCode: 404, message: "No such payment in this community." });

  const allocs = (read.allocs ?? []) as any[];
  const titles = new Map(allocs.filter((a) => a.payment_request).map((a) => [String(a.payment_request.id), String(a.payment_request.title ?? "Charge")]));
  const funds = new Map(allocs.filter((a) => a.fund).map((a) => [String(a.fund.id), String(a.fund.name ?? "")]));
  const lines = heldLines(allocs).map((l) => ({
    chargeId: l.chargeId,
    title: l.chargeId ? (titles.get(l.chargeId) ?? "Charge") : "Held as credit",
    fundName: funds.get(l.fundId) ?? "",
    heldCents: l.heldCents,
  }));
  const fee = Math.min(Math.max(0, cents(tx.convenience_fee)), cents(tx.amount));
  const refusal = refundableRefusal({ ...tx, id: String(tx.id) }, new Date());
  const waiting = ((read.refunds ?? []) as any[]).some((a) => isOpen(a.state) || (a.state === "approved" && !a.executed_at));
  return {
    payment: {
      id: String(tx.id),
      amountCents: cents(tx.amount),
      date: String(tx.received_on ?? tx.date_created ?? "").slice(0, 10),
      memberName: [tx.member?.first_name, tx.member?.last_name].filter(Boolean).join(" ") || "Household",
      card: tx.stripe_payment_method !== "us_bank_account",
    },
    refusal: refusal?.message ?? null,
    waiting,
    lines,
    feeLeftCents: Math.max(0, fee - feeRefundedOf(tx)),
    stripeFeeCents: Math.max(0, cents(tx.stripe_fee)),
  };
});
