/**
 * Stripe Financial Connections platform calls (docs/spec-bank-feed-stripe.md
 * §3 "Holder", §5.1): the ones made before a connection row exists, on the
 * platform account in the community's own Stripe mode. Missing keys answer 503
 * `stripe_fc_not_configured`; a Stripe failure answers 502 with `data.reason`
 * (our word, never Stripe's text). The Session's client secret goes back to
 * the route only: it is never stored or logged.
 */
import { readItems } from "@directus/sdk";
import { appMetadata } from "#core/shared/billing/stripe-app";
import type { StripeMode } from "#core/shared/billing/stripe-mode";
import type { FcAccount } from "#core/shared/bank/stripe-fc-map";
import { connectionKeysFromRuntime, openCredentials, type ConnectionKeys } from "#core/server/utils/connection-secrets";
import { getStripeForMode } from "#core/server/utils/stripe";
import { failureReasonOf, ProviderFailure } from "./call";
import { type FcStripe, fcCall, fcSealedOf } from "./stripe-fc";

export const STRIPE_FC_PLATFORM_TIMEOUT_MS = 10_000;

const NOT_CONFIGURED = "Bank feeds are not configured on this server yet.";
const DOWN = "Stripe didn't answer properly. Try again in a few minutes.";

/** The platform's Stripe client for `mode`; 503 `stripe_fc_not_configured` when its key is missing. */
export function fcStripeForMode(mode: StripeMode): FcStripe {
  const config = useRuntimeConfig() as Record<string, unknown>;
  const key = mode === "live" ? config.stripeSecretKeyLive : config.stripeSecretKeyTest;
  if (typeof key !== "string" || !key) {
    throw createError({ statusCode: 503, statusMessage: NOT_CONFIGURED, data: { reason: "stripe_fc_not_configured" } });
  }
  return getStripeForMode(mode) as unknown as FcStripe;
}

export interface FcPlatformOptions {
  /** Defaults to the platform client for the mode. */
  readonly stripe?: FcStripe;
  readonly signal?: AbortSignal;
}

const clientOf = (mode: StripeMode, opts: FcPlatformOptions) => opts.stripe ?? fcStripeForMode(mode);

/** One platform call: a failure answers 502 with our reason only. */
async function platformCall<T>(run: () => Promise<T>, opts: FcPlatformOptions): Promise<T> {
  try {
    return await fcCall(run, opts.signal ?? AbortSignal.timeout(STRIPE_FC_PLATFORM_TIMEOUT_MS));
  } catch (e) {
    const reason = failureReasonOf(e);
    throw createError({
      statusCode: 502,
      statusMessage: reason === "provider_auth" ? "Stripe refused the request." : DOWN,
      data: { reason },
    });
  }
}

const malformed = () => createError({ statusCode: 502, statusMessage: DOWN, data: { reason: "provider_down" } });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ── Holder ──────────────────────────────────────────────────────────────────

/** A `stripe_fc` row's sealed secret, as `ensureHolder` reads it. */
export interface HolderRow {
  readonly secret?: string | null;
}

export interface EnsureHolderOptions extends FcPlatformOptions {
  /** The org's `stripe_fc` rows, disconnected ones included (defaults to a Directus read). */
  readonly rows?: (orgId: string) => Promise<readonly HolderRow[]>;
  readonly keys?: ConnectionKeys;
}

async function holderRowsOf(orgId: string): Promise<HolderRow[]> {
  return (await getTypedDirectus().request(
    readItems("hoa_connections" as any, {
      filter: { organization: { _eq: orgId }, provider: { _eq: "stripe_fc" } } as any,
      fields: ["secret"] as any,
      limit: -1,
    } as any),
  )) as HolderRow[];
}

/**
 * The org's bank-feed Customer in `mode`: reused from any of its `stripe_fc`
 * rows sealed in that mode, else created (never `findOrCreateAppCustomer`:
 * that one finds the billing customer by email).
 */
export async function ensureHolder(orgId: string, mode: StripeMode, opts: EnsureHolderOptions = {}): Promise<string> {
  const rows = await (opts.rows ?? holderRowsOf)(orgId);
  let keys: ConnectionKeys | null = opts.keys ?? null;
  for (const row of rows) {
    if (!row.secret) continue;
    try {
      keys ??= connectionKeysFromRuntime();
      const sealed = fcSealedOf(openCredentials(row.secret, orgId, keys));
      if (sealed && sealed.mode === mode) return sealed.customer;
    } catch {
      // A row whose secret won't open is skipped: another may hold the Customer.
    }
  }
  const stripe = clientOf(mode, opts);
  const customer = await platformCall(
    () =>
      stripe.customers.create(
        { description: "HOA Connect bank feed", metadata: appMetadata({ organization_id: orgId, purpose: "bank_feed" }) },
        { idempotencyKey: `bank-holder:${orgId}:${mode}` },
      ),
    opts,
  );
  if (!isObj(customer) || typeof customer.id !== "string" || !customer.id.startsWith("cus_")) throw malformed();
  return customer.id;
}

// ── Session ─────────────────────────────────────────────────────────────────

/** A Session for the holder. The client secret is for the route's answer only. */
export async function createSession(
  input: { customer: string; mode: StripeMode },
  opts: FcPlatformOptions = {},
): Promise<{ sessionId: string; clientSecret: string }> {
  const stripe = clientOf(input.mode, opts);
  const s = await platformCall(
    () =>
      stripe.financialConnections.sessions.create({
        account_holder: { type: "customer", customer: input.customer },
        permissions: ["transactions", "balances"],
        filters: { countries: ["US"] },
      }),
    opts,
  );
  if (!isObj(s) || typeof s.id !== "string" || typeof s.client_secret !== "string" || !s.client_secret) throw malformed();
  return { sessionId: s.id, clientSecret: s.client_secret };
}

/**
 * The Session's accounts, read from Stripe (never ids from the client).
 * Refused (403 `session_not_ours`) when its holder is not the org's.
 */
export async function sessionAccounts(
  input: { sessionId: string; customer: string; mode: StripeMode },
  opts: FcPlatformOptions = {},
): Promise<{ accounts: FcAccount[]; institution: string | null }> {
  if (!/^fcsess_\w+$/.test(input.sessionId)) {
    throw createError({ statusCode: 400, statusMessage: "That bank link isn't valid.", data: { reason: "invalid_session" } });
  }
  const stripe = clientOf(input.mode, opts);
  const s = await platformCall(() => stripe.financialConnections.sessions.retrieve(input.sessionId), opts);
  if (!isObj(s)) throw malformed();
  const holder = isObj(s.account_holder) ? s.account_holder.customer : null;
  if (holder !== input.customer) {
    throw createError({ statusCode: 403, statusMessage: "That bank link isn't this community's.", data: { reason: "session_not_ours" } });
  }
  const list = isObj(s.accounts) && Array.isArray(s.accounts.data) ? s.accounts.data : null;
  if (!list) throw malformed();
  const accounts = list.filter((a): a is FcAccount => isObj(a) && typeof a.id === "string" && a.id.startsWith("fca_")) as FcAccount[];
  const institution = accounts.map((a) => a.institution_name).find((n): n is string => typeof n === "string" && !!n) ?? null;
  return { accounts, institution };
}

// ── Account features ────────────────────────────────────────────────────────

/** Subscribe the account to daily transaction refreshes (starts the first one). */
export async function subscribe(input: { account: string; mode: StripeMode }, opts: FcPlatformOptions = {}): Promise<void> {
  const stripe = clientOf(input.mode, opts);
  await platformCall(() => stripe.financialConnections.accounts.subscribe(input.account, { features: ["transactions"] }), opts);
}

/** The account as Stripe has it now (no balance refresh: reading is free); null when it is gone. */
export async function readAccount(input: { account: string; mode: StripeMode }, opts: FcPlatformOptions = {}): Promise<FcAccount | null> {
  const stripe = clientOf(input.mode, opts);
  let a: unknown;
  try {
    a = await fcCall(
      () => stripe.financialConnections.accounts.retrieve(input.account),
      opts.signal ?? AbortSignal.timeout(STRIPE_FC_PLATFORM_TIMEOUT_MS),
    );
  } catch (e) {
    if (e instanceof ProviderFailure && e.reason === "provider_auth") return null;
    throw createError({ statusCode: 502, statusMessage: DOWN, data: { reason: failureReasonOf(e) } });
  }
  if (!isObj(a) || typeof a.id !== "string" || !a.id.startsWith("fca_")) throw malformed();
  return a as unknown as FcAccount;
}

/** Disconnect the account. Idempotent: an account already disconnected or gone is fine. */
export async function disconnect(input: { account: string; mode: StripeMode }, opts: FcPlatformOptions = {}): Promise<void> {
  const stripe = clientOf(input.mode, opts);
  try {
    await fcCall(
      () => stripe.financialConnections.accounts.disconnect(input.account),
      opts.signal ?? AbortSignal.timeout(STRIPE_FC_PLATFORM_TIMEOUT_MS),
    );
  } catch (e) {
    if (e instanceof ProviderFailure && e.reason === "provider_auth") return;
    const reason = failureReasonOf(e);
    throw createError({ statusCode: 502, statusMessage: DOWN, data: { reason } });
  }
}
