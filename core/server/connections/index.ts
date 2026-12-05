/**
 * The adapter registry (docs/spec-connections.md, "Adapters"): which providers
 * HOA Connect can call, the credential fields each one takes, and how to make
 * its adapter for one category.
 *
 * Registered: the demo adapter, Swiftlane (step 3) and Verkada (step 5). A provider that is not registered cannot be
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
import { demoAccessAdapter, demoCameraAdapter } from "./demo";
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
  /** Aborted when the call's timeout passes: hand it to every fetch. */
  readonly signal: AbortSignal;
}

export interface AdapterEntry {
  readonly provider: ConnectionProvider;
  /** Every credential field is required and a non-empty string. */
  readonly credentialFields: readonly CredentialField[];
  create(category: ConnectionCategory, ctx: AdapterContext): ConnectionAdapter;
}

const demo: AdapterEntry = {
  provider: "demo",
  // The demo reads no system; its sealed secret is `{}` (the column is required).
  credentialFields: [],
  create: (category) => (category === "cameras" ? demoCameraAdapter() : demoAccessAdapter()),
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

const registry = new Map<ConnectionProvider, AdapterEntry>([
  [demo.provider, demo],
  [swiftlane.provider, swiftlane],
  [verkada.provider, verkada],
]);

/** The registered entry for `provider`, or null when HOA Connect cannot call it yet. */
export function adapterEntryOf(provider: unknown): AdapterEntry | null {
  return registry.get(provider as ConnectionProvider) ?? null;
}

/** The providers that can be added today. */
export function registeredProviders(): ConnectionProvider[] {
  return [...registry.keys()];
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
