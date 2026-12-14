/**
 * POST /api/pay/[token]/quote — re-price a pay link's payment
 * (docs/spec-pay-link.md §3.2): new ticks, a different amount, or a card's
 * funding before confirm (D-A). The signed-in quote's single-method path, with
 * the household and the community from the link's row only.
 *
 * Body `{ chargeIds, method, amountCents?, paymentMethodId?, paymentIntentId?,
 * sheetId }`, strict: a `memberId` (or anything else) is 400. The
 * `paymentIntentId` must carry this link's `pay_link_id`. Answers
 * `{ quote, cardFunding, intentAmountCents? }`.
 */
import { z } from "zod";
import { directChargeApplicationFeeCents, type CardFunding } from "#core/shared/billing/quote";
import { chargeIdsFromMetadata, clearedChargeIdKeys } from "#core/shared/billing/charge-detail";
import { getStripeForMode } from "#core/server/utils/stripe";
import { interestToDate } from "#core/server/utils/interest-to-date";
import { priceOrRefuse, quoteMetadata } from "#core/server/utils/pay-quote";
import { openPayLink, payLinkMode, readLinkContext, refusePayLink, requireJsonSameOrigin, refusePreview, setPayLinkHeaders } from "#core/server/utils/pay-links";
import { checkLinkAmount, linkBodyRefusals } from "#core/server/utils/pay-link-body";

const bodySchema = z
  .object({
    chargeIds: z.array(z.string().uuid()).min(1).max(100),
    method: z.enum(["us_bank_account", "card"]),
    amountCents: z.number().int().positive().nullish(),
    paymentMethodId: z.string().regex(/^pm_[A-Za-z0-9_]+$/).optional(),
    paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9_]+$/).optional(),
    sheetId: z.string().uuid(),
  })
  .strict();

const FUNDINGS: readonly CardFunding[] = ["credit", "debit", "prepaid"];
const REPRICEABLE = new Set(["requires_payment_method", "requires_confirmation"]);

export default defineEventHandler(async (event) => {
  setPayLinkHeaders(event);
  const log = { route: "quote", ip: clientIp(event) };
  requireJsonSameOrigin(event, log);
  const raw = await readBody(event);
  refusePreview(event, log, raw);
  linkBodyRefusals(raw, log);
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: "Validation failed", data: { reason: "invalid_body" } });
  const body = parsed.data;

  const link = await openPayLink(event, getRouterParam(event, "token"), "quote");
  const lc = await readLinkContext(link);
  const orgId = link.org.id;
  const memberId = link.member.id;
  const { ctx } = lc;
  // Interest up to the day is posted first, so the quote prices posted lines only (desk spec §16 item 11).
  const { chargeIds } = await interestToDate(orgId, memberId, body.chargeIds);
  checkLinkAmount(lc, chargeIds, body.amountCents, link.log);

  const connected = { stripeAccount: ctx.connectAccountId! };
  const stripe = body.paymentMethodId || body.paymentIntentId ? getStripeForMode(payLinkMode(link)) : null;
  let cardFunding: CardFunding = "unknown";
  if (stripe && body.method === "card" && body.paymentMethodId) {
    const pm = await stripe.paymentMethods.retrieve(body.paymentMethodId, undefined, connected);
    const f = pm.card?.funding as CardFunding | undefined;
    cardFunding = f && FUNDINGS.includes(f) ? f : "unknown";
  }
  const q = priceOrRefuse(ctx, { chargeIds, amountCents: body.amountCents, method: body.method, cardFunding });

  // Re-price this link's intent to the card it is about to confirm with.
  let intentAmountCents: number | null = null;
  if (stripe && body.paymentIntentId) {
    const pi = await stripe.paymentIntents.retrieve(body.paymentIntentId, undefined, connected);
    const md = (pi.metadata ?? {}) as Record<string, string>;
    const same = new Set(chargeIdsFromMetadata(md));
    const mine =
      md.pay_link_id === link.linkId &&
      md.organization_id === orgId &&
      md.member_id === memberId &&
      (md.sheet_id === body.sheetId || (same.size === new Set(chargeIds).size && chargeIds.every((id) => same.has(id))));
    if (!mine) refusePayLink(link.log, { statusCode: 404, reason: "invalid", log: "foreign_intent" });
    if (pi.amount !== q.totalCents && REPRICEABLE.has(pi.status)) {
      const next = quoteMetadata(q, ctx.fee, chargeIds);
      const updated = await stripe.paymentIntents.update(
        pi.id,
        { amount: q.totalCents, application_fee_amount: directChargeApplicationFeeCents(q), metadata: { ...clearedChargeIdKeys(md, next), ...next, card_funding: cardFunding } },
        connected,
      );
      intentAmountCents = updated.amount;
    } else {
      intentAmountCents = pi.amount;
    }
  }
  return { quote: q, cardFunding, ...(intentAmountCents != null ? { intentAmountCents } : {}) };
});
