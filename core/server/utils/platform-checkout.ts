// The one way an HOA Connect subscription is started: a community on its band
// (subscribe-band) and an agency's billing account (billing-account/subscribe).
//
// Stripe needs a subscription before it can draw the card form, so opening the
// form makes one, `incomplete`, that nobody has paid. That attempt is not a
// subscription to us: nothing about it is saved on the community, and Stripe is
// asked what is live rather than a stored id (docs/spec-saving-state.md §6).
//
//  - live (active, on trial with a card, overdue) or being paid → refused, with the reason;
//  - an unfinished attempt at the same plan → the same card form again;
//  - an unfinished attempt at another plan → closed, and a new one made.
//
// An attempt is closed by VOIDING its first invoice, never by canceling the
// subscription: Stripe refuses to void a paid invoice, so a payment that lands in
// that moment is kept. And it is made under an idempotency key naming the attempt
// before it, so requests that see the same history can make only one between them.
import type Stripe from "stripe";
import type { AcaciaInvoice } from "#core/server/utils/stripe";

const LIVE_REASON: Record<string, string> = {
  active: "already has an active subscription. Manage it from the billing portal.",
  paused: "already has a paused subscription. Manage it from the billing portal.",
  trialing: "already has a subscription on trial. Manage it from the billing portal.",
  past_due: "already has a subscription, and its payment is overdue. Update the card in the billing portal.",
  unpaid: "already has a subscription, and its payment is overdue. Update the card in the billing portal.",
};

const refuse = (message: string, code: string) => createError({ statusCode: 409, message, data: { code } });

const ROUNDS = 6;
const pause = () => new Promise((resolve) => setTimeout(resolve, 400));

const firstInvoice = (s: Stripe.Subscription) => (s.latest_invoice ?? null) as AcaciaInvoice | null;
const intentOf = (s: Stripe.Subscription) => (firstInvoice(s)?.payment_intent ?? null) as Stripe.PaymentIntent | null;

/** The secret the card form confirms: a SetupIntent (nothing due yet) or the first invoice's PaymentIntent. */
export function checkoutSecret(s: Stripe.Subscription): { clientSecret: string | null; type: "setup_intent" | "payment_intent" } {
  const setup = s.pending_setup_intent as Stripe.SetupIntent | null;
  if (setup) return { clientSecret: setup.client_secret, type: "setup_intent" };
  return { clientSecret: intentOf(s)?.client_secret ?? null, type: "payment_intent" };
}

/**
 * An attempt nobody finished: an unpaid first invoice, or a trial no card was
 * entered for. Stripe starts a trial's clock when the form opens, but to us it
 * has not begun: `pending_setup_intent` clears, with an event, once a card is in.
 */
export function isUnfinishedCheckout(s: Pick<Stripe.Subscription, "status" | "pending_setup_intent">): boolean {
  return s.status === "incomplete" || (s.status === "trialing" && !!s.pending_setup_intent);
}

/** Is this error about the idempotency key (taken, or answered before) rather than the request? */
const keyInFlight = (e: any) => e?.code === "idempotency_key_in_use";
const keySpent = (e: any) => e?.type === "StripeIdempotencyError" || e?.headers?.["idempotent-replayed"] === "true";

/** Close an unfinished attempt. False when Stripe won't, because it was finished or closed meanwhile. */
async function closeAttempt(stripe: Stripe, s: Stripe.Subscription): Promise<boolean> {
  const invoice = firstInvoice(s);
  try {
    // Tells the webhook this one was replaced, not abandoned.
    await stripe.subscriptions.update(s.id, { metadata: { replaced: "true" } });
    if (s.status === "trialing") {
      // The card form first: Stripe refuses once a card went in, and left alone
      // the form would still take one for a trial that is gone.
      const setup = s.pending_setup_intent as string | Stripe.SetupIntent;
      await stripe.setupIntents.cancel(typeof setup === "string" ? setup : setup.id);
      await stripe.subscriptions.cancel(s.id);
      return true;
    }
    if (!invoice?.id) return false;
    await stripe.invoices.voidInvoice(invoice.id);
    return true;
  } catch (e: any) {
    console.warn(`[platform-checkout] ${s.id} could not be closed:`, e?.message ?? e);
    return false;
  }
}

export interface PlatformCheckout {
  /** Who is subscribing, as the subscription's metadata names them. */
  owner: { key: "organization_id" | "billing_account_id"; id: string; noun: "community" | "billing account" };
  customerId: string;
  /** The subscription to make. `customer`, `payment_behavior` and `expand` are set here. */
  params: Omit<Stripe.SubscriptionCreateParams, "customer" | "payment_behavior" | "expand" | "metadata"> & { metadata: Record<string, string> };
}

/** The subscription whose card form to show. Throws a 409 when there must not be another. */
export async function openPlatformCheckout(stripe: Stripe, { owner, customerId, params }: PlatformCheckout): Promise<Stripe.Subscription> {
  // Everything that sets the price. Compared as a whole: any difference is another plan.
  const plan = JSON.stringify([params.items, params.add_invoice_items ?? [], params.discounts ?? [], params.trial_period_days ?? 0]);
  const metadata: Record<string, string> = { ...params.metadata, checkout_plan: plan };

  let newest = "";
  let spent = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const { data } = await stripe.subscriptions.list({
      customer: customerId,
      status: "all",
      limit: 100,
      expand: ["data.latest_invoice.payment_intent", "data.pending_setup_intent"],
    });
    // Newest first. A Stripe customer can be shared by one person's communities and accounts.
    const ours = data.filter((s) => s.metadata?.[owner.key] === owner.id);

    for (const s of ours) {
      const reason = LIVE_REASON[s.status];
      if (!reason || isUnfinishedCheckout(s)) continue;
      throw refuse(`This ${owner.noun} ${reason}`, s.status === "unpaid" ? "past_due" : s.status);
    }

    const open = ours.filter((s) => isUnfinishedCheckout(s) && firstInvoice(s)?.status !== "void");
    // (A trial's first invoice is for $0, and paid from the start.)
    if (open.some((s) => s.status === "incomplete" && (firstInvoice(s)?.status === "paid" || ["processing", "succeeded"].includes(intentOf(s)?.status ?? "")))) {
      throw refuse(`A payment for this ${owner.noun} is already on its way. Give it a few minutes, then refresh.`, "processing");
    }
    const same = open.find((s) => s.metadata.checkout_plan === plan && checkoutSecret(s).clientSecret);
    let allClosed = true;
    for (const s of open) if (s !== same) allClosed = (await closeAttempt(stripe, s)) && allClosed;
    if (!allClosed) {
      await pause();
      continue;
    }
    if (same) return same;

    const latest = ours[0]?.id ?? "none";
    if (latest !== newest) spent = 0;
    newest = latest;
    try {
      return await stripe.subscriptions.create(
        {
          ...params,
          customer: customerId,
          payment_behavior: "default_incomplete",
          expand: ["latest_invoice.payment_intent", "pending_setup_intent"],
          metadata,
        },
        { idempotencyKey: `platform-checkout:${owner.id}:${customerId}:${newest}:${spent}` },
      );
    } catch (e) {
      // Another request got there first: look again and use, or replace, what it made.
      // A key spent on a failure leaves nothing to find, so the next round takes the next key.
      if (!keyInFlight(e) && !keySpent(e)) throw e;
      if (keySpent(e)) spent++;
      await pause();
    }
  }
  throw refuse(`The card form for this ${owner.noun} is being opened somewhere else. Try again in a moment.`, "busy");
}

/**
 * Make the owner's Stripe customer once, however many requests ask: two
 * customers would hide each other's subscriptions. `make` gets the idempotency key.
 */
export async function platformCustomerOnce<T>(ownerId: string, previous: string | null, make: (idempotencyKey: string) => Promise<T>): Promise<T> {
  for (let round = 0; round < ROUNDS; round++) {
    try {
      return await make(`platform-customer:${ownerId}:${previous ?? "none"}`);
    } catch (e) {
      // Another person is making it, with their own email on it.
      if ((e as any)?.type === "StripeIdempotencyError") break;
      if (!keyInFlight(e)) throw e;
      await pause();
    }
  }
  throw refuse("The card form is being opened somewhere else. Try again in a moment.", "busy");
}

/** Close the card forms an owner left open, so none can be paid any more. */
export async function closeUnfinishedCheckouts(stripe: Stripe, owner: Pick<PlatformCheckout["owner"], "key" | "id">, customerId: string): Promise<void> {
  const { data } = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100, expand: ["data.latest_invoice"] });
  for (const s of data) if (isUnfinishedCheckout(s) && s.metadata?.[owner.key] === owner.id) await closeAttempt(stripe, s);
}
