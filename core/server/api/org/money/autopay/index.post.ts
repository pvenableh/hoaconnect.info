/**
 * POST /api/org/money/autopay `{ orgId, methodId, scope, ceilingCents? }` —
 * turn autopay on (or change it) with a saved method of the caller's own
 * (docs/spec-payments-owner.md §4.2). This is the written authorization of
 * Reg E 1005.10(b): the exact words and their time are stored on the method and
 * in `autopay_authorizations`, and the owner is emailed the copy.
 *
 * A new bank or card is saved first through `/api/stripe/connect/setup-intent`
 * and then named here.
 *
 * Guards: membership (own member only), `requireModule('payments')`, the
 * QuickBooks lead lock, the demo refused. One batched read.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { paymentOptionsOf } from "#core/shared/payments/options";
import { autopayEligible, readAutopay } from "#core/server/utils/autopay-read";
import { emailAuthorizationCopy, recordAuthorization } from "#core/server/utils/autopay-authorization";
import { refuseWhileQuickbooksLeads } from "#core/server/utils/quickbooks";
import { authorizationMethodLabel, autopayAuthorizationText } from "#core/shared/billing/autopay-authorization";

const schema = z.object({
  orgId: z.string().uuid(),
  methodId: z.string().uuid(),
  scope: z.enum(["dues", "all"]),
  ceilingCents: z.number().int().positive().max(100_000_000).nullable().optional(),
});

export default defineEventHandler(async (event) => {
  const parsed = schema.safeParse(await readBody(event));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Check the method, what it pays and the limit." });
  const { orgId, methodId, scope } = parsed.data;
  const { userId } = await requireAuthenticatedUser(event);
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");
  if (!memberId) throw createError({ statusCode: 403, message: "No member record for this community." });

  const r = await readAutopay(orgId, memberId, { who: true });
  if (r.lead) refuseWhileQuickbooksLeads();
  if (r.org.is_demo) throw createError({ statusCode: 403, message: "Autopay is disabled in the demo." });
  const account = r.org.stripe_connect_account_id;
  if (!account || !r.org.connect_charges_enabled) {
    throw createError({ statusCode: 409, message: "This association is not set up to take payments online yet.", data: { reason: "not_collecting" } });
  }
  if (paymentOptionsOn() && !paymentOptionsOf(r.org as never).methods.online) {
    throw createError({ statusCode: 409, message: "Online payment is off for this community.", data: { reason: "online_off" } });
  }
  if (!autopayEligible(r)) throw createError({ statusCode: 403, message: "Autopay is for members the community bills." });

  const missing = () => createError({ statusCode: 404, message: "No such saved payment method of yours.", data: { reason: "saved_method_missing" } });
  // The batch holds only the caller's active methods.
  const method = r.methods.find((m) => m.id === methodId);
  if (!method?.stripe_payment_method_id || !method.stripe_customer_id) throw missing();
  const { stripe, mode } = await getStripeFor(orgId);
  try {
    const pm = await stripe.paymentMethods.retrieve(method.stripe_payment_method_id, undefined, { stripeAccount: account });
    const customer = typeof pm.customer === "string" ? pm.customer : (pm.customer?.id ?? null);
    if (customer !== method.stripe_customer_id) throw missing();
  } catch (err: any) {
    if (err?.code === "resource_missing") throw missing();
    throw err;
  }

  const orgName = r.org.name || "your association";
  const ceiling = parsed.data.ceilingCents ? parsed.data.ceilingCents / 100 : null;
  const methodLabel = authorizationMethodLabel(method);
  const text = autopayAuthorizationText({ orgName, scope, ceiling, methodLabel });
  const authorizedAt = new Date().toISOString();
  const directus = getTypedDirectus();

  // The record first: autopay is never on without it (once the collection exists).
  await recordAuthorization(directus, {
    organization: orgId,
    member: memberId,
    memberName: r.memberName,
    paymentMethod: method.id,
    methodLabel,
    scope,
    ceiling,
    text,
    authorizedAt,
    livemode: mode === "live",
  });
  await directus.request(
    updateItem("payment_methods", method.id, {
      is_autopay: true,
      autopay_scope: scope,
      autopay_ceiling: ceiling,
      autopay_authorized_at: authorizedAt,
      autopay_authorization_text: text,
    }),
  );
  // One method per member: the rest are off.
  for (const m of r.methods) {
    if (m.id !== method.id && m.is_autopay) await directus.request(updateItem("payment_methods", m.id, { is_autopay: false }));
  }
  if (userId) await emailAuthorizationCopy(orgId, userId, orgName, text, authorizedAt);
  return { on: true, authorizedAt };
});
