/**
 * The adapter registry (docs/spec-connections.md, "Adapters"): which providers
 * HOA Connect can call, the credential fields each one takes, and how to make
 * its adapter for one category.
 *
 * Registered: the demo adapter, Swiftlane (step 3), Verkada (step 5), Plaid
 * and Stripe Financial Connections (bank feed) and QuickBooks (accounting, OAuth only). A provider that is not registered cannot be
 * added (the create route answers 400 `provider_unavailable`), so no token is
 * ever stored for something HOA Connect cannot read.
 *
 * Every call goes through `withConnection` (./call.ts), never an adapter
 * directly: that is where the credentials are opened, the timeout set and the
 * outcome written.
 */
import type { ConnectionAdapter } from "#core/shared/connections/categories";
import type { ConnectionCategory, ConnectionProvider } from "#core/shared/connections/records";
import type { ConnectionCredentials } from "#core/server/utils/connection-secrets";
import { demoAccessAdapter, demoAccountingAdapter, demoBankAdapter, demoCameraAdapter } from "./demo";
import { plaidAdapter, plaidConfigFromRuntime } from "./plaid";
import { quickbooksAdapter } from "./quickbooks";
import { fcSealedOf, stripeFcAdapter } from "./stripe-fc";
import { fcStripeForMode } from "./stripe-fc-platform";
import { ProviderFailure } from "./call";
import { quickbooksConfigFromRuntime } from "#core/server/quickbooks/oauth";
import { swiftlaneAdapter } from "./swiftlane";
import { verkadaAdapter } from "./verkada";

/** One credential the admin types in Setup › Connections. Write-only: never read back. */
export interface CredentialField {
  readonly key: string;
  readonly label: string;
  /** The field the hint (last four characters) is taken from. At most one per provider. */
  readonly hint?: boolean;
}

export interface AdapterContext {
  readonly credentials: ConnectionCredentials;
  /** The connection's non-secret settings. */
  readonly settings: Record<string, unknown> | null;
  /**
   * Reseal `next` with the current key and write it to the row, before the
   * caller uses what is in it. For credentials the provider rotates (Intuit
   * issues a new refresh token on every refresh and the old one stops
   * working): throws when the write fails, so a token that was not saved is
   * never used. Replaces the whole secret.
   */
  saveCredentials(next: ConnectionCredentials): Promise<void>;
  /** Aborted when the call's timeout passes: hand it to every fetch. */
  readonly signal: AbortSignal;
}

export interface AdapterEntry {
  readonly provider: ConnectionProvider;
  /** Every credential field is required and a non-empty string. */
  readonly credentialFields: readonly CredentialField[];
  /**
   * False when the credentials cannot be typed in (Plaid's come from a Link
   * exchange): the provider is left out of `registeredProviders` and the admin
   * create route's picker. Default true.
   */
  readonly addable?: boolean;
  /**
   * True when the credentials only come from the provider's own sign-in
   * (QuickBooks' OAuth callback). No credential fields; the generic create
   * route refuses it (400 `provider_unavailable`) and the picker leaves it out.
   */
  readonly oauth?: true;
  create(category: ConnectionCategory, ctx: AdapterContext): ConnectionAdapter;
}

const demo: AdapterEntry = {
  provider: "demo",
  // The demo reads no system; its sealed secret is `{}` (the column is required).
  credentialFields: [],
  create: (category) =>
    category === "cameras"
      ? demoCameraAdapter()
      : category === "bank_feed"
        ? demoBankAdapter()
        : category === "accounting"
          ? demoAccountingAdapter()
          : demoAccessAdapter(),
};

const swiftlane: AdapterEntry = {
  provider: "swiftlane",
  credentialFields: [{ key: "token", label: "API token", hint: true }],
  create: (_category, { credentials, signal }) => swiftlaneAdapter(credentials.token ?? "", { signal }),
};

const verkada: AdapterEntry = {
  provider: "verkada",
  // The region is found from the key (verkada.ts); `settings.region` pins it.
  credentialFields: [{ key: "apiKey", label: "API key", hint: true }],
  create: (_category, { credentials, settings, signal }) =>
    verkadaAdapter(credentials.apiKey ?? "", { signal, region: typeof settings?.region === "string" ? settings.region : null }),
};

const plaid: AdapterEntry = {
  provider: "plaid",
  // Typed credentials are refused: the access token only comes from a Link
  // exchange (plaid-platform.ts), sealed as `{ accessToken, itemId }`.
  credentialFields: [],
  addable: false,
  create: (_category, { credentials, signal }) => {
    const config = plaidConfigFromRuntime();
    if (!config) {
      throw createError({ statusCode: 503, statusMessage: "Bank feeds are not configured on this server yet.", data: { reason: "plaid_not_configured" } });
    }
    return plaidAdapter(credentials.accessToken ?? "", { config, signal });
  },
};

const stripeFc: AdapterEntry = {
  provider: "stripe_fc",
  // Sealed by the connect route as `{ mode, customer, accounts }` from a
  // Session read from Stripe; never typed in.
  credentialFields: [],
  addable: false,
  create: (_category, { credentials, signal }) => {
    const sealed = fcSealedOf(credentials);
    if (!sealed) throw new ProviderFailure("provider_auth");
    return stripeFcAdapter(sealed, { stripe: fcStripeForMode(sealed.mode), signal });
  },
};

const quickbooks: AdapterEntry = {
  provider: "quickbooks",
  // Tokens come only from Intuit's sign-in, sealed as
  // `{ accessToken, refreshToken, accessExpiresAt, refreshExpiresAt, realmId }`.
  credentialFields: [],
  oauth: true,
  create: (_category, { credentials, signal, saveCredentials }) => {
    const config = quickbooksConfigFromRuntime();
    if (!config) {
      throw createError({ statusCode: 503, statusMessage: "QuickBooks is not configured on this server yet.", data: { reason: "not_configured" } });
    }
    return quickbooksAdapter(credentials, { config, signal, saveCredentials });
  },
};

const registry = new Map<ConnectionProvider, AdapterEntry>([
  [demo.provider, demo],
  [swiftlane.provider, swiftlane],
  [verkada.provider, verkada],
  [plaid.provider, plaid],
  [stripeFc.provider, stripeFc],
  [quickbooks.provider, quickbooks],
]);

/** The registered entry for `provider`, or null when HOA Connect cannot call it yet. */
export function adapterEntryOf(provider: unknown): AdapterEntry | null {
  return registry.get(provider as ConnectionProvider) ?? null;
}

/** The providers an admin can add today by typing credentials. */
export function registeredProviders(): ConnectionProvider[] {
  return [...registry.values()].filter((e) => e.addable !== false && !e.oauth).map((e) => e.provider);
}

/**
 * Register (or replace) a provider's entry. The adapters' own modules call it
 * at import (steps 3 and 5); tests use it to stand a failing adapter in for
 * the demo one. Returns a function that puts the previous entry back.
 */
export function registerAdapter(entry: AdapterEntry): () => void {
  const before = registry.get(entry.provider);
  registry.set(entry.provider, entry);
  return () => {
    if (before) registry.set(entry.provider, before);
    else registry.delete(entry.provider);
  };
}
