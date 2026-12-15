// POST /api/stripe/billing-account/subscribe
// Agency billing P2 (docs/plan-agency-multi-property-billing.md §7): create the
// ONE Stripe customer + ONE subscription for a billing account, with
// `quantity` = the initial active-property count on a flat per-seat price.
// One trial per agency. Returns a SetupIntent (trial) or PaymentIntent (no trial)
// client secret, as /api/stripe/subscribe-band does. Owner / billing_admin only.
// Opening the form saves only the Stripe customer; see utils/platform-checkout.ts.
//
// The price is the agency plan's, chosen on the server: until 2026-11-12 the
// browser's `priceId`, `quantity` and `trialDays` (up to 365) went straight to
// Stripe, so any account owner — and anyone can create an account — could
// subscribe on any price in the shared Stripe account, at one seat, with a
// year's trial. `priceId` must now be one of the two agency prices; a seat
// override or a trial takes HOA Connect staff with `billing.write`.
import { z } from "zod";
import { opsCan } from "#core/shared/ops/permissions";
import { appMetadata } from "#core/shared/billing/stripe-app";
import type Stripe from "stripe";
import { updateItem } from "@directus/sdk";
import { checkoutSecret, openPlatformCheckout, platformCustomerOnce, type PlatformCheckout } from "#core/server/utils/platform-checkout";

const schema = z.object({
  accountId: z.string().min(1),
  priceId: z.string().min(1, "Price ID is required"),
  billingCycle: z.enum(["monthly", "yearly"]).optional(),
  trialDays: z.number().int().min(0).max(365).optional(),
  // Override the auto-computed seat count (defaults to active property count, min 1).
  quantity: z.number().int().min(1).optional(),
});

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message: parsed.error.errors.map((e) => e.message).join(", "),
    });
  }
  const { accountId, priceId } = parsed.data;

  // Authorize: must manage this account.
  await requireBillingAccountRole(event, accountId, ["owner", "billing_admin"]);

  const { agencyPriceIdMonthly, agencyPriceIdYearly } = useRuntimeConfig().public as Record<string, string | undefined>;
  if (priceId !== agencyPriceIdYearly && priceId !== agencyPriceIdMonthly) {
    throw createError({ statusCode: 400, message: "That is not an agency plan price." });
  }

  // A seat override or a trial is a staff decision, not the customer's.
  const actor = await getPlatformActor(event);
  const staff = opsCan(actor?.role, "billing.write");
  const trialDays = staff ? parsed.data.trialDays : undefined;
  const quantity = staff ? parsed.data.quantity : undefined;

  const account = await getBillingAccount(accountId);
  const stripe = getStripe();
  const directus = getTypedDirectus();

  // 1. Get or create the single Stripe customer.
  let customerId: string | undefined = account.stripe_customer_id || undefined;
  const ownerEmail = account.owner?.email;
  const ownerName =
    [account.owner?.first_name, account.owner?.last_name].filter(Boolean).join(" ") ||
    account.name;

  if (!customerId) {
    if (!ownerEmail) {
      throw createError({
        statusCode: 400,
        message: "Billing account has no owner email to create a Stripe customer",
      });
    }
    // Scoped to HOA Connect's customers — the Stripe account is Hue's, shared.
    customerId = (
      await platformCustomerOnce(accountId, null, (key) =>
        findOrCreateAppCustomer(stripe, { email: ownerEmail, name: ownerName, metadata: { billing_account_id: accountId } }, key)
      )
    ).id;
    // Before the subscription exists: the next try must look under the same customer.
    await directus.request(updateItem("billing_accounts", accountId, { stripe_customer_id: customerId }));
  }

  // 2. Seat quantity = explicit override, else active property count (min 1).
  const seats = quantity ?? Math.max(1, await countActiveProperties(accountId));

  // 3. The subscription behind the card form (one item, per-seat quantity): an
  // unfinished attempt again, or a new one. Refused while one is live.
  const params: PlatformCheckout["params"] = {
    items: [{ price: priceId, quantity: seats }],
    payment_settings: { save_default_payment_method: "on_subscription" },
    metadata: appMetadata({ billing_account_id: accountId }),
    proration_behavior: "create_prorations",
  };
  if (trialDays && trialDays > 0) {
    params.trial_period_days = trialDays;
    // A trial whose card form was left ends as nothing, not as an unpaid bill.
    params.trial_settings = { end_behavior: { missing_payment_method: "cancel" } };
  }

  // Nothing about the subscription is saved here: nobody has paid yet. The
  // webhook records it once they have.
  const subscription = await openPlatformCheckout(stripe, {
    owner: { key: "billing_account_id", id: accountId, noun: "billing account" },
    customerId,
    params,
  });
  const { clientSecret, type } = checkoutSecret(subscription);

  return {
    accountId,
    subscriptionId: subscription.id,
    customerId,
    seats: subscription.items?.data?.[0]?.quantity ?? seats,
    clientSecret,
    type,
    /** What the card is charged today, from Stripe's own invoice. $0 on a trial. */
    amountDueCents: (subscription.latest_invoice as Stripe.Invoice | null)?.amount_due ?? null,
    status: subscription.status,
    trialEnd: subscription.trial_end
      ? new Date(subscription.trial_end * 1000).toISOString()
      : null,
  };
});
