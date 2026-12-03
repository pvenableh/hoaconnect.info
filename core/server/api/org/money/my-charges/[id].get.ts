/**
 * GET /api/org/money/my-charges/[id]?orgId= — one of the caller's own charges,
 * for the resident's charge page (/[slug]/payments/:id): the charge, the late
 * fees it drew, the payments that cover it, and the board's waive and move
 * approvals on them.
 *
 * Members can read their own charges and transactions in Directus, but not
 * `money_approvals`, and a payment that covers several charges (autopay) links
 * only the first by `payment_request`; the rest are in its metadata. So this
 * reads with the server token, and scopes every read itself:
 *
 *  - 403 unless the caller is an active member of this community;
 *  - the charge is read only among this community's rows whose member is the
 *    caller (`member.user`, the member policy's own-rows rule), so someone
 *    else's charge, or one in another community, is a 404;
 *  - payments are the charge member's own, in this community;
 *  - approvals are cut to kind, state, amount and decided date: never who
 *    asked, who voted, or why (approvalView).
 *
 * Two round trips: the charge first (the rest hang on its member and fees).
 */
import {
  approvalView,
  chargeDetailFilter,
  paymentsCovering,
  splitChargeAndFees,
  type ChargeApprovalView,
  type StoredPayment,
} from "#core/shared/billing/charge-detail";

const CHARGE_FIELDS = [
  "id", "title", "description", "status", "request_type", "source", "source_id",
  "amount", "amount_paid", "amount_remaining", "due_date", "paid_at", "period_start", "period_end",
  "waiver", "withdrawn_at", "organization", "member.id", "unit.unit_number",
  "member.units.is_primary_unit", "member.units.end_date", "member.units.unit_id.unit_number",
];

const PAYMENT_FIELDS = [
  "id", "amount", "status", "date_created", "stripe_payment_method", "last4",
  "stripe_payment_intent_id", "stripe_charge_id", "receipt_url", "payment_request", "metadata",
];

export default defineEventHandler(async (event) => {
  const { userId } = await requireAuthenticatedUser(event);
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const id = String(getRouterParam(event, "id") || "");
  if (!id) throw createError({ statusCode: 400, message: "A charge id is required" });

  await requireMembership(event, orgId);

  const { charges } = await readItemsBatch({
    charges: {
      collection: "payment_requests",
      filter: chargeDetailFilter(orgId, String(userId), id),
      fields: CHARGE_FIELDS,
      sort: ["date_created"],
      limit: 50,
    },
  });
  const { charge, lateFees } = splitChargeAndFees((charges ?? []) as any[], id);
  if (!charge) throw createError({ statusCode: 404, message: "No such charge of yours in this community." });

  const memberId = typeof charge.member === "object" && charge.member ? String(charge.member.id) : String(charge.member);
  const subjects = [String(charge.id), ...lateFees.map((f: any) => String(f.id))];

  const { payments, approvals } = await readItemsBatch({
    payments: {
      collection: "payment_transactions",
      filter: { organization: { _eq: orgId }, member: { _eq: memberId }, status: { _eq: "succeeded" } },
      fields: PAYMENT_FIELDS,
      sort: ["date_created"],
      limit: 500,
    },
    approvals: {
      collection: "money_approvals",
      filter: { organization: { _eq: orgId }, charge: { _in: subjects }, kind: { _in: ["waive", "move"] } },
      fields: ["charge", "kind", "state", "amount", "decided_at"],
      sort: ["date_created"],
      limit: 100,
    },
  });

  return {
    charge,
    lateFees,
    payments: paymentsCovering((payments ?? []) as StoredPayment[], id),
    approvals: (approvals ?? []).map(approvalView).filter((a: ChargeApprovalView | null): a is ChargeApprovalView => !!a),
  };
});
