/**
 * POST /api/org/payments/record
 *
 * Record a payment that arrived outside the app — a cheque, a bank transfer,
 * cash at a meeting — and put it in the community's permanent record.
 *
 * The admin payments screen did all three of these from the browser: create the
 * `payment_transactions` row, mark the charge paid, and nothing else. The third
 * thing is the point of this route. Money arriving is the other half of the
 * money story the ledger tells, and an offline payment is exactly the one that
 * later gets disputed — "I paid that in March" against a manager who has since
 * left and a spreadsheet nobody kept.
 *
 * **Board-only.** One payment names one household; see `buildPaymentRecordedEntry`
 * for why that default is not a matter of taste.
 *
 * Admin only. Marking someone's account paid on their behalf is not a grant we
 * hand to a manager by default — an admin can do it, and the entry says who did.
 */

import { ledgerActorFor } from "#core/server/utils/member-names";
import { createItem, readItems } from "@directus/sdk";
import { buildPaymentRecordedEntry } from "#core/shared/ledger/entries";
import { allocateTransaction, allocationDate, allocationsByFund, asApplyOrder, toAllocCharge } from "#core/server/utils/allocations";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = await readBody(event);

  const orgId = String(body?.orgId || "").trim();
  const requestId = String(body?.paymentRequestId || "").trim();
  if (!orgId || !requestId) {
    throw createError({
      statusCode: 400,
      statusMessage: "orgId and paymentRequestId are required",
    });
  }

  const admin = await checkAdminAccess(event, orgId);
  if (!admin.isAdmin) {
    throw createError({
      statusCode: 403,
      statusMessage: "Only an administrator can record a payment.",
    });
  }
  await requireModule(event, orgId, "payments");

  const directus = getTypedDirectus();

  const [requests, orgs] = await Promise.all([
    // Through the org filter: a charge from another community must miss.
    directus.request(
      readItems("payment_requests", {
        filter: { id: { _eq: requestId }, organization: { _eq: orgId } },
        fields: [
          "id",
          "title",
          "status",
          "amount",
          "amount_paid",
          "amount_remaining",
          "organization",
          "due_date",
          "date_created",
          "request_type",
          "fund",
          "paid_at",
          "member.id",
          "member.first_name",
          "member.last_name",
          "member.email",
        ] as any,
        limit: 1,
      })
    ) as Promise<any[]>,
    directus.request(
      readItems("hoa_organizations", {
        filter: { id: { _eq: orgId } },
        fields: ["name", "allocation_order"] as any,
        limit: 1,
      })
    ) as Promise<any[]>,
  ]);

  const request = requests?.[0];
  if (!request) {
    throw createError({ statusCode: 404, statusMessage: "No such charge in this community." });
  }
  if (request.status === "canceled") {
    // Nothing is owed on it: the whole cheque would land as credit.
    throw createError({ statusCode: 409, statusMessage: "That charge was canceled, so there is nothing to record against it." });
  }
  // What the charge still owes, in cents, from its amount and what it was paid
  // (decimal columns arrive as strings; `amount_remaining` can lag behind).
  const owedCents = toAllocCharge(request).remainingCents;
  if (request.status === "paid" || owedCents <= 0) {
    // Already settled: no second transaction, no second entry.
    return { recordedPayment: false, recorded: false, recordError: null, summary: null };
  }
  const amount = owedCents / 100;

  const member = request.member && typeof request.member === "object" ? request.member : null;
  const memberId = member?.id ? String(member.id) : null;
  const memberName =
    [member?.first_name, member?.last_name].filter(Boolean).join(" ").trim() || null;

  const paidAt = new Date().toISOString();

  // `stripe_payment_intent_id` is UNIQUE on the instance, and a manual one is
  // `manual_<charge>`: a second click racing the first is refused here, and
  // reads as already settled (the first click books it).
  let transaction: { id?: string };
  try {
    transaction = (await directus.request(
      createItem("payment_transactions", {
        organization: orgId,
        member: memberId,
        payment_request: requestId,
        amount,
        currency: "usd",
        status: "succeeded",
        description: `Manual payment — ${request.title ?? "charge"}`,
        stripe_payment_intent_id: `manual_${requestId}`,
        notes: "Recorded manually by an admin (offline payment).",
      } as any)
    )) as { id?: string };
  } catch (e) {
    if (!isRecordNotUnique(e)) throw e;
    return { recordedPayment: false, recorded: false, recordError: null, summary: null };
  }

  // The split goes through allocate.ts like an online payment's (Q5): the
  // charge takes what it owes, anything over is the member's credit in
  // Operating, and the rows put the cheque in its fund.
  const booked = transaction?.id
    ? await allocateTransaction(directus, {
        orgId,
        transactionId: String(transaction.id),
        memberId,
        date: allocationDate(paidAt),
        amountCents: owedCents,
        chargeIds: [requestId],
        charges: [request],
        order: asApplyOrder(orgs?.[0]?.allocation_order),
      })
    : null;

  // A waiver of this charge still open has nothing left to give up (docs/spec-money-approvals.md).
  if (booked?.paidChargeIds.includes(requestId)) {
    await closeWaiversOfPaidCharge(orgId, requestId, await safeRequestOrigin(event).catch(() => null));
  }

  const user: any = session.user ?? {};

  const entry = buildPaymentRecordedEntry({
    organizationId: orgId,
    organizationName: orgs?.[0]?.name ?? null,
    payment: {
      transactionId: transaction?.id ?? null,
      memberId,
      memberName,
      amount,
      currency: "usd",
      // The charge's own title, not the synthetic "Manual payment — …" string
      // the transaction row carries: the entry should read like the charge did.
      description: request.title ?? null,
      method: "offline",
      reference: `manual_${requestId}`,
    },
    status: "succeeded",
    source: "manual",
    // The admin who recorded it — unlike an online payment, where the actor is
    // the payer. Both are true answers to "who did this".
    actor: await ledgerActorFor(orgId, user),
    occurredAt: paidAt,
  });

  const logged = entry && booked?.lines.length
    ? { ...entry, payload: { ...entry.payload, allocations: allocationsByFund(booked.lines), credit: booked.creditCents / 100 } }
    : entry;

  let recorded = false;
  let recordError: string | null = null;
  if (logged) {
    try {
      await writeAuditEntry(logged);
      recorded = true;
    } catch (e: any) {
      console.error("[payments/record] audit write failed:", e);
      recordError = e?.message || "The payment was saved but could not be recorded in the ledger.";
    }
  }

  // The member's receipt, bell + push — nothing to do if they have no app account.
  await notifyPaymentReceived(directus, { organizationId: orgId, memberId, amount, currency: "usd", label: request.title ?? null });

  return { recordedPayment: true, recorded, recordError, summary: entry?.summary ?? null };
});
