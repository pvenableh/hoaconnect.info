/**
 * The one builder of a dues PaymentIntent (docs/spec-pay-link.md §3.3,
 * D-108). `POST /api/stripe/paymentintent` (a signed-in owner or their
 * representative) and `POST /api/pay/[token]/intent` (a pay link) both call
 * it, so they share the metadata the webhook books from, the idempotency key,
 * the fee rule and the direct charge on the community's connected account
 * (spec-payments-owner §3.1, D-1).
 *
 * The caller has already priced the payment (`priceOrRefuse`) and refused
 * what it must; this turns the quote into create parameters.
 */
import type Stripe from "stripe";
import { STRIPE_APP } from "#core/shared/billing/stripe-app";
import { aheadMetadata, payIdempotencyKey, quoteMetadata, type AheadPick, type PayContext } from "#core/server/utils/pay-quote";
import { AHEAD_KEY } from "#core/shared/billing/pay-ahead";
import { directChargeApplicationFeeCents, type PayMethod, type Quote } from "#core/shared/billing/quote";
import { chargeIdsFromMetadata } from "#core/shared/billing/charge-detail";
import { oneUnit } from "#core/shared/money/unit-money";

/** Who is paying: the signed-in member (maybe for an owner they manage), or a pay link. */
export type DuesPayer =
  | { kind: "member"; callerId: string; /** `paid_by_*` when a representative pays (paymentintent.post.ts). */ paidBy: Record<string, string> }
  | { kind: "pay_link"; linkId: string; /** An extra address for the app's receipt (§3.3), this payment only. */ receiptTo?: string | null };

export interface DuesIntentInput {
  orgId: string;
  memberId: string;
  payer: DuesPayer;
  ctx: PayContext;
  quote: Quote;
  /** The ticked charge ids (interest to date included), without pay-ahead months. */
  chargeIds: string[];
  method: PayMethod;
  ahead?: AheadPick;
  sheetId?: string;
  currency: string;
  statementDescriptor: string;
  /** Stripe's own receipt: the signed-in sheet's. A link never sets it (the app sends the receipt, D-116). */
  receiptEmail?: string;
  /** The other create parameters the body can change: Stripe refuses a reused key with different parameters. */
  idempotencyExtra: string;
  now?: number;
}

export interface DuesIntent {
  options: Stripe.PaymentIntentCreateParams;
  idempotencyKey: string;
  /** The community's connected account: every request is made on it. */
  connected: { stripeAccount: string };
}

function unitKey(q: Quote, ctx: PayContext): { unit_id?: string } {
  const unit = oneUnit(q.lines.map((l) => ctx.chargeUnits?.[l.chargeId]));
  return unit ? { unit_id: unit } : {};
}

function payerKeys(payer: DuesPayer): Record<string, string> {
  if (payer.kind === "member") return payer.paidBy;
  return {
    paid_via: "pay_link",
    pay_link_id: payer.linkId,
    ...(payer.receiptTo ? { receipt_to: payer.receiptTo } : {}),
  };
}

/**
 * The create parameters of a dues payment: exactly the quote's total, a
 * direct charge on the community's account with `directChargeApplicationFeeCents`
 * (the owner's fee less Stripe's cost, which the community's account pays),
 * and the server's own metadata (client metadata is never spread here: the
 * webhook books from these keys).
 */
export function buildDuesIntent(i: DuesIntentInput): DuesIntent {
  const { ctx, quote: q } = i;
  if (!ctx.connectAccountId) throw new Error("buildDuesIntent: no connected account (the caller refuses not_collecting first)");
  const options: Stripe.PaymentIntentCreateParams = {
    amount: q.totalCents,
    currency: i.currency,
    ...(i.receiptEmail ? { receipt_email: i.receiptEmail } : {}),
    statement_descriptor: i.statementDescriptor,
    metadata: {
      app: STRIPE_APP, // the Stripe account is Hue's, shared — the webhook books only tagged/org intents
      environment: process.env.NODE_ENV || "development",
      organization_id: i.orgId,
      member_id: i.memberId,
      // The webhook books one named charge from this key until package 1.2
      // reads charge_ids.
      payment_request_id: i.chargeIds.length === 1 ? i.chargeIds[0]! : "",
      ...quoteMetadata(q, ctx.fee, i.chargeIds),
      ...(i.ahead ? aheadMetadata(i.ahead) : {}),
      // The one home the paid charges are billed on; absent when they span several (§17.2).
      ...unitKey(q, ctx),
      ...(i.sheetId ? { sheet_id: i.sheetId } : {}),
      ...payerKeys(i.payer),
    },
  };
  // The platform's share comes back as the application fee: the owner's fee,
  // or Stripe's cost when that is more, less nothing of the dues
  // (spec-payments-exact §1.4). The community's account pays Stripe.
  const applicationFee = directChargeApplicationFeeCents(q);
  if (applicationFee > 0) options.application_fee_amount = applicationFee;
  options.metadata = { ...options.metadata, connect_account_id: ctx.connectAccountId, charge_type: "direct" };

  const idempotencyKey = payIdempotencyKey({
    orgId: i.orgId,
    memberId: i.memberId,
    chargeIds: i.chargeIds,
    amountCents: q.totalCents,
    method: i.method,
    extra: i.idempotencyExtra,
    ...(i.now != null ? { now: i.now } : {}),
  });
  return { options, idempotencyKey, connected: { stripeAccount: ctx.connectAccountId } };
}

/**
 * The sheet's own intent, repriced for a new method (spec §1.3: one intent per
 * sheet). It must be this member's, made by the same payer kind (a link's
 * intent carries its `pay_link_id`; a signed-in sheet's carries none), for
 * these charges or made by the same sheet (the owner changed the ticks), and
 * still unconfirmed.
 */
export async function updateDuesIntent(
  stripe: Stripe,
  intentId: string,
  o: Stripe.PaymentIntentCreateParams,
  chargeIds: string[],
  connected: { stripeAccount: string },
  sheetId?: string,
): Promise<Stripe.PaymentIntent> {
  let pi: Stripe.PaymentIntent;
  try {
    pi = await stripe.paymentIntents.retrieve(intentId, undefined, connected);
  } catch (err: any) {
    // An intent the sheet made before D-1 lives on the platform account, not
    // this one: the sheet starts a new one.
    if (err?.code === "resource_missing") throw notUpdatable();
    throw err;
  }
  const md = (pi.metadata ?? {}) as Record<string, string>;
  const want = (o.metadata ?? {}) as Record<string, string>;
  const same = new Set(chargeIdsFromMetadata(md));
  const mine =
    md.organization_id === want.organization_id &&
    md.member_id === want.member_id &&
    (md.pay_link_id ?? "") === (want.pay_link_id ?? "") &&
    ((!!sheetId && md.sheet_id === sheetId) || (same.size === new Set(chargeIds).size && chargeIds.every((id) => same.has(id))));
  if (!mine) throw createError({ statusCode: 404, message: "No such payment of yours." });
  if (pi.status !== "requires_payment_method" && pi.status !== "requires_confirmation") throw notUpdatable();
  // "Use this next time" is changed on the same intent, so what the owner typed
  // into Stripe's fields stays. A customer can be added but not taken off:
  // switched off, it stays and `setup_future_usage` is cleared, so nothing is
  // saved. Another customer is a different intent.
  const wantCustomer = (o.customer as string | undefined) ?? null;
  const hasCustomer = typeof pi.customer === "string" ? pi.customer : (pi.customer?.id ?? null);
  if (wantCustomer && hasCustomer && wantCustomer !== hasCustomer) throw notUpdatable();
  return stripe.paymentIntents.update(
    intentId,
    {
      amount: o.amount,
      ...(o.description ? { description: o.description } : {}),
      payment_method_types: o.payment_method_types,
      ...(o.payment_method_options ? { payment_method_options: o.payment_method_options } : {}),
      ...(wantCustomer && !hasCustomer ? { customer: wantCustomer } : {}),
      ...(o.setup_future_usage ? { setup_future_usage: o.setup_future_usage } : pi.setup_future_usage ? { setup_future_usage: "" } : {}),
      metadata: { ...clearedKeys(md, want), ...want },
      application_fee_amount: o.application_fee_amount ?? 0,
    },
    connected,
  );
}

const notUpdatable = () =>
  createError({
    statusCode: 409,
    message: "This payment can no longer be changed.",
    data: { reason: "intent_not_updatable" },
  });

/** Stripe merges metadata: a key the new metadata drops (a `charge_ids_2`…) is unset with "". */
function clearedKeys(had: Record<string, string>, next: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(had)) if ((/^charge_ids(_\d+)?$/.test(k) || k === "unit_id" || k === "receipt_to" || AHEAD_KEY.test(k)) && !(k in (next ?? {}))) out[k] = "";
  return out;
}
