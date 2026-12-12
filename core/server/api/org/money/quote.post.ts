/**
 * POST /api/org/money/quote — what an online payment costs, before the owner
 * pays (docs/spec-payments-exact.md §1.2; plan §3 rule 1). The browser sends
 * charge ids and a method; the server answers the lines, the fee and the total
 * in cents (core/shared/billing/quote.ts).
 *
 * Body `{ organizationId, chargeIds, method, amountCents?, memberId?,
 * paymentMethodId?, paymentIntentId?, sheetId? }`. With `options: [{ method }]`
 * (at most 7) instead of `method`, the answer is `{ quotes: [{ method, quote }],
 * cardPercentBps, paymentInstructions, connectAccountId, livemode }` (the last
 * two load Stripe.js for the wallet buttons; a saved method that is gone is
 * left out), all priced from the one batched read
 * (the sheet shows each method's fee). `sheetId` keys the intent, not the price.
 * Same guards, in the same order, as
 * `stripe/paymentintent.post.ts`: membership (an owner's representative pays
 * for the owner through `memberId`), `requireModule('payments')`, not
 * QuickBooks-led (inside the one batched read), not the demo.
 *
 * Card funding (D-A): with `paymentMethodId` the card's funding is read from
 * Stripe and the quote prices it (debit and prepaid carry no fee). With
 * `paymentIntentId` too, the intent this member made for these charges is
 * re-priced to match before the sheet confirms it.
 */
import { z } from "zod";
import { readPayContext, payingMemberFor, priceOrRefuse, quoteMetadata } from "#core/server/utils/pay-quote";
import { directChargeApplicationFeeCents, type CardFunding } from "#core/shared/billing/quote";
import { chargeIdsFromMetadata } from "#core/shared/billing/charge-detail";
import { readSavedMethod } from "#core/server/utils/connected-customer";

const bodySchema = z.object({
  organizationId: z.string().uuid(),
  chargeIds: z.array(z.string().uuid()).min(1).max(100),
  method: z.enum(["us_bank_account", "card"]).optional(),
  // Each option is a method, or one of the payer's saved methods (spec-payments-owner §3.3):
  // priced with that method's real type and card funding, read from Stripe.
  options: z
    .array(z.object({ method: z.enum(["us_bank_account", "card"]).optional(), savedMethodId: z.string().uuid().optional() }).refine((o) => !!o.method || !!o.savedMethodId))
    .min(1)
    // The two kinds plus at most five saved methods (§3.2).
    .max(7)
    .optional(),
  sheetId: z.string().uuid().optional(),
  amountCents: z.number().int().positive().nullish(),
  memberId: z.string().uuid().optional(),
  paymentMethodId: z.string().regex(/^pm_[A-Za-z0-9_]+$/).optional(),
  paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9_]+$/).optional(),
});

const FUNDINGS: readonly CardFunding[] = ["credit", "debit", "prepaid"];
const REPRICEABLE = new Set(["requires_payment_method", "requires_confirmation"]);

export default defineEventHandler(async (event) => {
  const parsed = bodySchema.safeParse(await readBody(event));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Validation failed", data: parsed.error.errors });
  const body = parsed.data;
  if (!body.method && !body.options) throw createError({ statusCode: 400, message: "Validation failed" });
  const orgId = body.organizationId;

  const membership = (await requireMembership(event, orgId)) as { memberId?: string | null };
  const memberId = await payingMemberFor(orgId, membership.memberId, body.memberId, body.chargeIds);
  await requireModule(event, orgId, "payments");
  const ctx = await readPayContext(orgId, memberId);
  if (await isDemoOrg(orgId)) throw createError({ statusCode: 403, message: "Payments are disabled in the demo." });

  // Owner payments are direct charges on the community's account (D-1): a
  // payment method or intent the sheet made lives there.
  const connected = ctx.connectAccountId ? { stripeAccount: ctx.connectAccountId } : undefined;

  if (body.options) {
    const needsStripe = body.options.some((o) => o.savedMethodId);
    if (needsStripe && !connected) {
      throw createError({ statusCode: 409, message: "Your community is not set up to take payments online yet.", data: { reason: "not_collecting" } });
    }
    const stripe = needsStripe ? (await getStripeFor(orgId)).stripe : null;
    const quotes = [];
    for (const o of body.options) {
      if (o.savedMethodId) {
        // The saved method is the payer's own (a representative pays with theirs).
        let saved;
        try {
          saved = await readSavedMethod(stripe!, getTypedDirectus(), { orgId, payerId: membership.memberId!, savedMethodId: o.savedMethodId, connected: connected! });
        } catch (err: any) {
          // One stale method does not stop the sheet: it is not offered.
          if (err?.data?.reason === "saved_method_missing") continue;
          throw err;
        }
        quotes.push({
          method: saved.type,
          savedMethodId: o.savedMethodId,
          cardFunding: saved.funding,
          quote: priceOrRefuse(ctx, { chargeIds: body.chargeIds, amountCents: body.amountCents, method: saved.type, cardFunding: saved.funding }),
        });
      } else {
        quotes.push({ method: o.method!, quote: priceOrRefuse(ctx, { chargeIds: body.chargeIds, amountCents: body.amountCents, method: o.method! }) });
      }
    }
    return {
      quotes,
      cardPercentBps: ctx.fee.cardPercentBps,
      paymentInstructions: ctx.paymentInstructions ?? null,
      connectAccountId: ctx.connectChargesEnabled ? ctx.connectAccountId : null,
      livemode: ctx.connectAccountId && ctx.connectChargesEnabled ? (await getStripeFor(orgId)).mode === "live" : false,
    };
  }
  const method = body.method!;

  let cardFunding: CardFunding = "unknown";
  // The community's own Stripe mode (spec-payments-exact §7): the method and
  // the intent were made with that mode's publishable key.
  const stripe = method === "card" && body.paymentMethodId ? (await getStripeFor(orgId)).stripe : null;
  if (stripe && body.paymentMethodId) {
    const pm = await stripe.paymentMethods.retrieve(body.paymentMethodId, undefined, connected);
    const f = pm.card?.funding as CardFunding | undefined;
    cardFunding = f && FUNDINGS.includes(f) ? f : "unknown";
  }

  const q = priceOrRefuse(ctx, { chargeIds: body.chargeIds, amountCents: body.amountCents, method, cardFunding });

  // Re-price the sheet's intent to the card it is about to confirm with.
  let intentAmountCents: number | null = null;
  if (stripe && body.paymentIntentId) {
    const pi = await stripe.paymentIntents.retrieve(body.paymentIntentId, undefined, connected);
    const md = (pi.metadata ?? {}) as Record<string, string>;
    const same = new Set(chargeIdsFromMetadata(md));
    const mine =
      md.organization_id === orgId &&
      md.member_id === memberId &&
      same.size === new Set(body.chargeIds).size &&
      body.chargeIds.every((id) => same.has(id));
    if (!mine) throw createError({ statusCode: 404, message: "No such payment of yours." });
    if (pi.amount !== q.totalCents && REPRICEABLE.has(pi.status)) {
      // A direct charge's fee, as paymentintent.post.ts sets it.
      const updated = await stripe.paymentIntents.update(
        pi.id,
        { amount: q.totalCents, application_fee_amount: directChargeApplicationFeeCents(q), metadata: { ...quoteMetadata(q, ctx.fee, body.chargeIds), card_funding: cardFunding } },
        connected,
      );
      intentAmountCents = updated.amount;
    } else {
      intentAmountCents = pi.amount;
    }
  }

  return { quote: q, cardFunding, paymentInstructions: ctx.paymentInstructions ?? null, ...(intentAmountCents != null ? { intentAmountCents } : {}) };
});
