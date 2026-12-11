// server/utils/stripe.ts
// Shared Stripe client factory. Mirrors the inline setup the existing
// /api/stripe/* routes use (test key off prod NODE_ENV, pinned apiVersion),
// in one place so the agency billing-account routes don't duplicate it.
import Stripe from "stripe";
import { readItem } from "@directus/sdk";
import { appCustomerSearchQuery, appMetadata } from "#core/shared/billing/stripe-app";
import { modeOfOrg, type OrgModeFields, type StripeMode } from "#core/shared/billing/stripe-mode";

// Keep in lockstep with the existing routes (subscribe-band.post.ts,
// webhook.post.ts) so a single account/customer graph is spoken to consistently.
// stripe-node v20 types assume its own pinned version ("…clover"), but we
// deliberately stay on the acacia wire format until the basil invoice migration
// (invoice.payment_intent/subscription moved) is done — hence the cast.
export const STRIPE_API_VERSION = "2024-11-20.acacia" as unknown as Stripe.LatestApiVersion;

// Acacia response shapes for fields the v20 (clover) types dropped. With the
// pinned STRIPE_API_VERSION above these fields ARE present at runtime.
export type AcaciaInvoice = Stripe.Invoice & {
  payment_intent?: string | Stripe.PaymentIntent | null;
  subscription?: string | Stripe.Subscription | null;
};

/**
 * Whether Stripe should transact in LIVE mode. Explicit `STRIPE_MODE=test|live`
 * overrides everything so the production instance can run in test mode for full
 * onboarding + payment dry-runs; unset falls back to NODE_ENV (unchanged default).
 * Mirror of `stripeLiveMode` in core/nuxt.config.ts — keep the two in lockstep.
 */
export function isStripeLiveMode(): boolean {
  const mode = (process.env.STRIPE_MODE || "").toLowerCase();
  if (mode === "test") return false;
  if (mode === "live") return true;
  return process.env.NODE_ENV === "production";
}

export type { StripeMode } from "#core/shared/billing/stripe-mode";

/** The platform's default mode: what a community without its own flag runs in. */
export function platformStripeMode(): StripeMode {
  return isStripeLiveMode() ? "live" : "test";
}

/**
 * Whether `hoa_organizations.payments_test_mode` and
 * `payment_transactions.livemode` exist yet. They come with
 * scripts/add-payment-fee-fields.ts, so they share its gate
 * (PAYMENT_FEE_FIELDS=1); until then nothing reads or writes them and every
 * community runs in the platform's mode.
 */
export const paymentModeFieldsOn = (env: Record<string, string | undefined> = process.env): boolean =>
  env.PAYMENT_FEE_FIELDS === "1";

export function getStripeSecretKeyForMode(mode: StripeMode): string {
  const config = useRuntimeConfig();
  const key = mode === "live" ? config.stripeSecretKeyLive : config.stripeSecretKeyTest;
  if (!key) {
    throw createError({ statusCode: 500, message: `Stripe secret key not configured for ${mode} mode` });
  }
  return key as string;
}

/** The platform's own key (subscriptions, add-ons, the ops console). */
export function getStripeSecretKey(): string {
  return getStripeSecretKeyForMode(platformStripeMode());
}

export function getStripeForMode(mode: StripeMode): Stripe {
  return new Stripe(getStripeSecretKeyForMode(mode), {
    apiVersion: STRIPE_API_VERSION,
    typescript: true,
  });
}

/**
 * The platform's own Stripe client: HOA Connect's subscriptions, add-ons, AI
 * credits and the ops console. A community's dues use `getStripeFor(orgId)`.
 */
export function getStripe(): Stripe {
  return getStripeForMode(platformStripeMode());
}

/**
 * A community's Stripe mode (spec-payments-exact §7): its
 * `payments_test_mode` flag, else the platform's. Fails closed: when the flag
 * can't be read, nothing is charged, so a test community never falls through
 * to a live key.
 */
export async function stripeModeFor(orgId: string): Promise<StripeMode> {
  const platformLive = isStripeLiveMode();
  if (!paymentModeFieldsOn()) return modeOfOrg(null, platformLive);
  let org: OrgModeFields | null;
  try {
    org = (await getTypedDirectus().request(
      readItem("hoa_organizations", orgId, { fields: ["payments_test_mode"] as any }),
    )) as OrgModeFields | null;
  } catch (e: any) {
    console.error(`[stripe] payment mode of ${orgId} unreadable:`, e?.message ?? e);
    throw createError({ statusCode: 503, message: "Payments can't be set up just now. Try again in a minute." });
  }
  return modeOfOrg(org, platformLive);
}

/** The community's Stripe client and the mode it speaks. */
export async function getStripeFor(orgId: string): Promise<{ stripe: Stripe; mode: StripeMode }> {
  const mode = await stripeModeFor(orgId);
  return { stripe: getStripeForMode(mode), mode };
}

export interface WebhookSecret {
  secret: string;
  mode: StripeMode;
}

/**
 * Every signing secret the webhook route accepts, in both modes (a test
 * community's events come signed by the test endpoints even when the platform
 * is live). Per mode: the endpoint for events on Hue's own account
 * (`STRIPE_WEBHOOK_SECRET_TEST` / `_LIVE`), then the Connect endpoint for events
 * on connected accounts (`STRIPE_WEBHOOK_SECRET_CONNECT_TEST` / `_LIVE`). Stripe
 * won't put both kinds on one endpoint, and each endpoint signs with its own
 * secret. The base `STRIPE_WEBHOOK_SECRET` stands in for the platform mode's
 * account secret when that one is unset. The platform's mode comes first.
 */
export function getStripeWebhookSecrets(): WebhookSecret[] {
  const config = useRuntimeConfig();
  const platform = platformStripeMode();
  const of = (mode: StripeMode): (string | undefined)[] => {
    const account = (mode === "live" ? config.stripeWebhookSecretLive : config.stripeWebhookSecretTest) as string | undefined;
    const connect = (mode === "live" ? config.stripeWebhookSecretConnectLive : config.stripeWebhookSecretConnectTest) as
      | string
      | undefined;
    return [account || (mode === platform ? (config.stripeWebhookSecret as string | undefined) : undefined), connect];
  };
  const other: StripeMode = platform === "live" ? "test" : "live";
  const out: WebhookSecret[] = [];
  const seen = new Set<string>();
  for (const mode of [platform, other]) {
    for (const secret of of(mode)) {
      if (typeof secret !== "string" || !secret || seen.has(secret)) continue;
      seen.add(secret);
      out.push({ secret, mode });
    }
  }
  return out;
}

/**
 * Find-or-create a Stripe customer that is HOA Connect's. The account is Hue's
 * and shared (see core/shared/billing/stripe-app.ts), so a plain
 * `customers.list({ email })` could hand back a customer of another Hue
 * product and hang an HOA subscription off it. Search is scoped by the app tag;
 * Stripe Search is eventually consistent (~1 min), so the worst case is a
 * second HOA Connect customer for the same email — never someone else's.
 */
export async function findOrCreateAppCustomer(
  stripe: Stripe,
  input: { email: string; name?: string | null; metadata?: Record<string, string | number | null | undefined> }
): Promise<Stripe.Customer> {
  const found = await stripe.customers.search({ query: appCustomerSearchQuery(input.email), limit: 1 });
  if (found.data[0]) return found.data[0];
  return stripe.customers.create({
    email: input.email,
    name: input.name || undefined,
    metadata: appMetadata(input.metadata ?? {}),
  });
}
