/**
 * POST /api/pay/[token]/intent — pay from a link (docs/spec-pay-link.md
 * §3.3). The PaymentIntent is for the link's household only, a direct charge
 * on the community's connected account, built by the one builder
 * (`buildDuesIntent`, D-108) from the shared quote (`priceOrRefuse`, which
 * runs `planPayment`). Its metadata is the signed-in sheet's, plus
 * `paid_via: pay_link` and `pay_link_id`; never `paid_by_*`.
 *
 * Body `{ chargeIds, method, amountCents?, quoteTotalCents, sheetId,
 * paymentIntentId?, receiptEmail? }`, strict. Refused: pay ahead (400
 * `ahead_not_on_link`), saved methods and saving one (400 `not_on_link`),
 * a different amount under the floor (400 `amount_too_small`, D-110), a card
 * after 3 failed card payments on this link in 24 hours (429 `card_paused`),
 * a total that moved (409 `quote_changed`). No customer, no
 * `setup_future_usage` and no Stripe `receipt_email`: the app sends the
 * receipt (3.2). `receiptEmail` is an extra address for that receipt, kept in
 * the intent's metadata only (`receipt_to`).
 *
 * Answers `{ clientSecret, id, connectAccountId, livemode, status, quote }`.
 */
import Stripe from "stripe";
import { z } from "zod";
import { cardPausedFor } from "#core/shared/billing/pay-link";
import { getStripeForMode } from "#core/server/utils/stripe";
import { interestToDate } from "#core/server/utils/interest-to-date";
import { priceOrRefuse } from "#core/server/utils/pay-quote";
import { buildDuesIntent, updateDuesIntent } from "#core/server/utils/dues-intent";
import { logPayLink, openPayLink, payLinkMode, readLinkContext, refusePayLink, requireJsonSameOrigin, refusePreview, setPayLinkHeaders } from "#core/server/utils/pay-links";
import { checkLinkAmount, linkBodyRefusals } from "#core/server/utils/pay-link-body";

const bodySchema = z
  .object({
    chargeIds: z.array(z.string().uuid()).min(1).max(100),
    method: z.enum(["us_bank_account", "card"]),
    amountCents: z.number().int().positive().nullish(),
    quoteTotalCents: z.number().int().nonnegative(),
    sheetId: z.string().uuid(),
    paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9_]+$/).optional(),
    receiptEmail: z.string().max(254).email().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  setPayLinkHeaders(event);
  const log = { route: "intent", ip: clientIp(event) };
  requireJsonSameOrigin(event, log);
  const raw = await readBody(event);
  refusePreview(event, log, raw);
  linkBodyRefusals(raw, log);
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: "Validation failed", data: { reason: "invalid_body" } });
  const body = parsed.data;

  const now = new Date();
  const link = await openPayLink(event, getRouterParam(event, "token"), "intent", now);
  if (body.method === "card" && cardPausedFor(link.row.card_failures, now)) refusePayLink(link.log, { statusCode: 429, reason: "card_paused" });
  const lc = await readLinkContext(link, { now });
  const orgId = link.org.id;
  const memberId = link.member.id;
  const { ctx } = lc;

  // Interest up to the day is posted before pricing, so the webhook books it like any line.
  const { chargeIds } = await interestToDate(orgId, memberId, body.chargeIds);
  checkLinkAmount(lc, chargeIds, body.amountCents, link.log);
  const q = priceOrRefuse(ctx, { chargeIds, amountCents: body.amountCents, method: body.method });
  if (body.quoteTotalCents !== q.totalCents) {
    const message = "The amount changed. Check it and pay again.";
    throw createError({ statusCode: 409, statusMessage: message, message, data: { reason: "quote_changed", quote: q } });
  }

  const config = useRuntimeConfig();
  const receiptTo = body.receiptEmail?.trim().toLowerCase() || null;
  const { options, idempotencyKey, connected } = buildDuesIntent({
    orgId,
    memberId,
    payer: { kind: "pay_link", linkId: link.linkId, receiptTo },
    ctx,
    quote: q,
    chargeIds,
    method: body.method,
    sheetId: body.sheetId,
    currency: "usd",
    statementDescriptor: (config.public as { companyName?: string }).companyName?.substring(0, 22) || "HOA Connect",
    idempotencyExtra: JSON.stringify(["pay_link", link.linkId, receiptTo ?? "", body.sheetId]),
  });
  options.payment_method_types = [body.method];
  if (body.method === "us_bank_account") {
    options.payment_method_options = { us_bank_account: { financial_connections: { permissions: ["payment_method"] } } };
  }

  const mode = payLinkMode(link);
  const stripe = getStripeForMode(mode);
  let pi: Stripe.PaymentIntent;
  try {
    pi = body.paymentIntentId
      ? await updateDuesIntent(stripe, body.paymentIntentId, options, chargeIds, connected, body.sheetId)
      : await stripe.paymentIntents.create(options, { ...connected, idempotencyKey });
  } catch (error: any) {
    if (error instanceof Stripe.errors.StripeError) {
      console.error("[pay-link] intent failed", { linkId: link.linkId, code: error.code, type: error.type });
      throw createError({ statusCode: error.statusCode || 400, message: error.message, data: { reason: "stripe", code: error.code } });
    }
    throw error;
  }
  logPayLink(link.log, "intent", pi.id);
  return {
    clientSecret: pi.client_secret,
    id: pi.id,
    connectAccountId: connected.stripeAccount,
    livemode: mode === "live",
    status: pi.status,
    quote: q,
  };
});
