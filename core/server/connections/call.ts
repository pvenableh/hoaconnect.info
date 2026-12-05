/**
 * The one way to call a provider (docs/spec-connections.md, "Adapters",
 * "Routes"): `withConnection(row, run)`.
 *
 *   1. Open the sealed credentials (connection-secrets.ts). A missing or bad
 *      key answers 503 "Connections are not configured"; credentials that no
 *      longer open set the connection `failing`.
 *   2. Make the provider's adapter from the registry (./index.ts).
 *   3. Run `run(adapter)` with a 10-second timeout; the adapter gets an abort
 *      signal for its fetches.
 *   4. Write the outcome on the row: `last_ok_at` (and `failing` back to
 *      `active`) after a success; `last_error`, our own sentence, after a
 *      failure, and `failing` after a 401 or 403. Nothing from the provider's
 *      answer is written or sent to the browser.
 *
 * Failures answer 502 with `data.reason` (provider_auth, provider_down,
 * provider_timeout) and a sentence for the page.
 *
 * A paused connection is not called (409 `connection_paused`) unless the
 * caller says so (`allowPaused`, for an admin's Test).
 *
 * The row is read by the route with CONNECTION_SECRET_FIELDS: this file is the
 * only place `secret` is opened, and nothing here returns it.
 */
import { updateItem } from "@directus/sdk";
import type { ConnectionAdapter, ProviderFailureReason } from "#core/shared/connections/categories";
import {
  PROVIDER_LABELS,
  connectionCategoryOf,
  connectionProviderOf,
  lastErrorOf,
  type ConnectionStatus,
} from "#core/shared/connections/records";
import {
  ConnectionSecretsError,
  connectionKeysFromRuntime,
  openCredentials,
  type ConnectionCredentials,
  sealCredentials,
  type ConnectionKeys,
} from "#core/server/utils/connection-secrets";
import { adapterEntryOf } from "./index";

/** Every provider read gives up after this long. */
export const CONNECTION_TIMEOUT_MS = 10_000;

/**
 * The budget a sync pass passes as `timeoutMs` (docs/spec-quickbooks.md §1.5):
 * a pass makes many calls, so it gets its own, longer budget. The adapter
 * still aborts each fetch at CONNECTION_TIMEOUT_MS.
 */
export const CONNECTION_SYNC_TIMEOUT_MS = 25_000;

/**
 * A success within this long of the last recorded one is not written again:
 * a page that lists, then opens photos, should not write the row each time.
 * A success after a failure is always written.
 */
export const LAST_OK_WRITE_INTERVAL_MS = 60_000;

/**
 * The fields the adapter path reads: the public ones and the sealed secret.
 * Never on a route's answer.
 */
export const CONNECTION_SECRET_FIELDS = [
  "id",
  "organization",
  "category",
  "provider",
  "label",
  "status",
  "secret",
  "settings",
  "last_ok_at",
  "last_error",
] as const;

export interface SealedConnectionRow {
  readonly id: string;
  readonly organization: string | { id?: string | null } | null;
  readonly category: string | null;
  readonly provider: string | null;
  readonly status?: string | null;
  readonly secret?: string | null;
  readonly settings?: Record<string, unknown> | null;
  readonly last_ok_at?: string | null;
  readonly last_error?: string | null;
}

/**
 * Thrown by an adapter when the provider answered with an HTTP error. Only the
 * status is kept: the body never leaves the adapter.
 */
export class ProviderHttpError extends Error {
  constructor(readonly status: number) {
    super(`provider answered ${status}`);
    this.name = "ProviderHttpError";
  }
}

/** Thrown by an adapter (or a test result) for a known reason. */
export class ProviderFailure extends Error {
  constructor(readonly reason: ProviderFailureReason) {
    super(reason);
    this.name = "ProviderFailure";
  }
}

/** The sentence shown for a failure (and saved as `last_error`). Ours, never the provider's. */
export function providerFailureText(reason: ProviderFailureReason, provider: unknown): string {
  const p = connectionProviderOf(provider);
  const name = p ? PROVIDER_LABELS[p] : "The provider";
  switch (reason) {
    case "provider_auth":
      return `${name} refused the saved credentials. An admin needs to replace them.`;
    case "provider_timeout":
      return `${name} didn't answer within ${CONNECTION_TIMEOUT_MS / 1000} seconds. Try again in a few minutes.`;
    default:
      return `${name} didn't answer properly. Try again in a few minutes.`;
  }
}

export const UNREADABLE_CREDENTIALS_TEXT = "The saved credentials no longer open. An admin needs to replace them.";
export const NOT_CONFIGURED_TEXT = "Connections are not configured on this server yet.";

/** Why a call failed, from whatever was thrown. */
export function failureReasonOf(e: unknown): ProviderFailureReason {
  if (e instanceof ProviderFailure) return e.reason;
  if (e instanceof ProviderHttpError) return e.status === 401 || e.status === 403 ? "provider_auth" : "provider_down";
  const name = (e as { name?: string } | null)?.name;
  if (name === "AbortError" || name === "TimeoutError") return "provider_timeout";
  const status = (e as { status?: number; statusCode?: number } | null)?.status ?? (e as { statusCode?: number } | null)?.statusCode;
  if (status === 401 || status === 403) return "provider_auth";
  return "provider_down";
}

function orgIdOf(row: SealedConnectionRow): string {
  const o = row.organization;
  return (typeof o === "string" ? o : o?.id) ?? "";
}

async function writeOutcome(id: string, data: Record<string, unknown>): Promise<void> {
  try {
    await getTypedDirectus().request(updateItem("hoa_connections" as any, id, data as any, { fields: ["id"] } as any));
  } catch (e) {
    // The answer stands; the next call writes it again.
    console.warn(`[connections] ${id}: outcome not written:`, (e as Error)?.message ?? e);
  }
}

/** Like writeOutcome, but a failure is thrown: a rotated token that was not saved must not be used. */
async function writeSecret(id: string, data: { secret: string; key_version: number }): Promise<void> {
  await getTypedDirectus().request(updateItem("hoa_connections" as any, id, data as any, { fields: ["id"] } as any));
}

function fail(statusCode: number, reason: string, text: string): never {
  throw createError({ statusCode, statusMessage: text, data: { reason } });
}

export interface WithConnectionOptions {
  /** Call a paused connection (an admin's Test). Its status stays paused. */
  readonly allowPaused?: boolean;
  readonly timeoutMs?: number;
  readonly now?: () => Date;
  /** The keys; the runtime's by default. */
  readonly keys?: ConnectionKeys;
}

/** Open, call, record. See the file's header. */
export async function withConnection<T>(
  row: SealedConnectionRow,
  run: (adapter: ConnectionAdapter) => Promise<T>,
  opts: WithConnectionOptions = {}
): Promise<T> {
  const now = opts.now ?? (() => new Date());
  const status = (row.status ?? "active") as ConnectionStatus;
  if (status === "paused" && !opts.allowPaused) {
    fail(409, "connection_paused", "This connection is paused. An admin can turn it back on in Setup › Connections.");
  }

  const orgId = orgIdOf(row);
  let credentials: ConnectionCredentials;
  let keys: ConnectionKeys;
  try {
    keys = opts.keys ?? connectionKeysFromRuntime();
    credentials = openCredentials(String(row.secret ?? ""), orgId, keys);
  } catch (e) {
    if (e instanceof ConnectionSecretsError && (e.reason === "key_missing" || e.reason === "key_invalid")) {
      console.error(`[connections] ${e.reason}: connections are unavailable on this server.`);
      fail(503, "not_configured", NOT_CONFIGURED_TEXT);
    }
    // key_unknown, tampered, malformed: the row's credentials are lost.
    await writeOutcome(row.id, { status: status === "paused" ? "paused" : "failing", last_error: lastErrorOf(UNREADABLE_CREDENTIALS_TEXT) });
    fail(502, "provider_auth", UNREADABLE_CREDENTIALS_TEXT);
  }

  const category = connectionCategoryOf(row.category);
  const entry = adapterEntryOf(row.provider);
  if (!category || !entry) fail(502, "provider_down", providerFailureText("provider_down", row.provider));

  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? CONNECTION_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ProviderFailure("provider_timeout"));
    }, timeoutMs);
  });

  try {
    // Writes are chained: two saves in one call land in order, the last one wins.
    // Once written, the caller's row carries the new secret too: a sync pass
    // makes many calls with the row it read once, and a later call that opened
    // the old secret would refresh again with a refresh token Intuit has
    // already replaced (invalid_grant, and the link would go failing).
    let saving: Promise<void> = Promise.resolve();
    const saveCredentials = (next: ConnectionCredentials): Promise<void> => {
      saving = saving.then(async () => {
        const sealed = sealCredentials(next, orgId, keys);
        await writeSecret(row.id, { secret: sealed.sealed, key_version: sealed.keyVersion });
        (row as { secret?: string | null }).secret = sealed.sealed;
      });
      return saving;
    };
    const adapter = entry.create(category, { credentials, settings: row.settings ?? null, signal: controller.signal, saveCredentials });
    const result = await Promise.race([run(adapter), timedOut]);
    const at = now();
    const lastOk = row.last_ok_at ? Date.parse(row.last_ok_at) : Number.NaN;
    const recent = !Number.isNaN(lastOk) && at.getTime() - lastOk < LAST_OK_WRITE_INTERVAL_MS;
    if (status === "failing" || row.last_error || !recent) {
      await writeOutcome(row.id, { last_ok_at: at.toISOString(), last_error: null, ...(status === "failing" ? { status: "active" } : {}) });
    }
    return result;
  } catch (e) {
    // Everything thrown here came from the adapter (keep `run` to adapter
    // calls; log the view and answer after it returns).
    const reason = failureReasonOf(e);
    const text = providerFailureText(reason, row.provider);
    await writeOutcome(row.id, {
      last_error: lastErrorOf(text),
      ...(reason === "provider_auth" && status !== "paused" ? { status: "failing" } : {}),
    });
    fail(502, reason, text);
  } finally {
    clearTimeout(timer);
  }
}
