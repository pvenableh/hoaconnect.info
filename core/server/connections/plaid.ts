/**
 * The Plaid bank-feed adapter (docs/spec-bank-accounts.md §5; Decided 12:
 * plain `fetch`, no `plaid` package). It owns the few request and answer
 * shapes it reads.
 *
 * Every call is a JSON POST to the base URL for `PLAID_ENV` with the client id
 * and secret in Plaid's headers. The `signal` from withConnection goes to every
 * fetch. Plaid's error body is read only for its `error_code`, matched against
 * a fixed list; nothing of its text is kept, logged or passed on. Failures:
 *   - HTTP 400 with ITEM_LOGIN_REQUIRED, INVALID_ACCESS_TOKEN or ITEM_NOT_FOUND
 *     (or any 401/403): `provider_auth` (the row goes `failing`);
 *   - RATE_LIMIT_EXCEEDED, any 5xx, any other error, an answer that is not the
 *     JSON expected: `provider_down`;
 *   - a timeout aborts the fetch (AbortError → `provider_timeout` in call.ts).
 * `PlaidFailure.code` carries the matched code (ours) so the sync can restart
 * on TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION.
 *
 * Secrets are never logged.
 */
import type { BankAccountInfo, BankFeedAdapter, BankSyncPage, ConnectionTestResult } from "#core/shared/connections/categories";
import type { PlaidTransaction } from "#core/shared/bank/plaid-map";
import { ProviderFailure, failureReasonOf } from "./call";

export const PLAID_BASE_URLS = Object.freeze({
  sandbox: "https://sandbox.plaid.com",
  production: "https://production.plaid.com",
});
export type PlaidEnv = keyof typeof PLAID_BASE_URLS;
export const PLAID_API_VERSION = "2020-09-14";
/** Plaid's page size for /transactions/sync (its maximum). */
export const PLAID_SYNC_COUNT = 500;

/** Plaid error codes the adapter tells apart. Anything else is a plain `provider_down`. */
const AUTH_CODES: ReadonlySet<string> = new Set(["ITEM_LOGIN_REQUIRED", "INVALID_ACCESS_TOKEN", "ITEM_NOT_FOUND"]);
export const PLAID_MUTATION_CODE = "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION";
const KNOWN_CODES: ReadonlySet<string> = new Set([...AUTH_CODES, "RATE_LIMIT_EXCEEDED", PLAID_MUTATION_CODE]);

/**
 * A provider failure that also says which known Plaid code caused it (ours,
 * never Plaid's text). A function, not a subclass: call.ts imports the registry
 * that imports this file, so ProviderFailure is not defined yet at load.
 */
export type PlaidFailure = ProviderFailure & { readonly code: string | null };

export function plaidFailure(reason: ProviderFailure["reason"], code: string | null = null): PlaidFailure {
  return Object.assign(new ProviderFailure(reason), { code });
}

/** True for the failure the sync restarts from its saved cursor on. */
export function isMutationDuringPagination(e: unknown): boolean {
  return e instanceof ProviderFailure && (e as Partial<PlaidFailure>).code === PLAID_MUTATION_CODE;
}

export interface PlaidConfig {
  readonly clientId: string;
  readonly secret: string;
  readonly env: PlaidEnv;
  /** The OAuth return URI registered with Plaid, or "". */
  readonly redirectUri: string;
}

/** The config from runtime keys; null when the client id or secret is missing, or `PLAID_ENV` is not sandbox or production (empty means sandbox). */
export function plaidConfigOf(raw: {
  plaidClientId?: unknown;
  plaidSecret?: unknown;
  plaidEnv?: unknown;
  plaidRedirectUri?: unknown;
}): PlaidConfig | null {
  const clientId = typeof raw.plaidClientId === "string" ? raw.plaidClientId.trim() : "";
  const secret = typeof raw.plaidSecret === "string" ? raw.plaidSecret.trim() : "";
  const env = (typeof raw.plaidEnv === "string" ? raw.plaidEnv.trim().toLowerCase() : "") || "sandbox";
  if (!clientId || !secret || !(env in PLAID_BASE_URLS)) return null;
  return {
    clientId,
    secret,
    env: env as PlaidEnv,
    redirectUri: typeof raw.plaidRedirectUri === "string" ? raw.plaidRedirectUri.trim() : "",
  };
}

/** The config from the server's runtime config. */
export function plaidConfigFromRuntime(): PlaidConfig | null {
  return plaidConfigOf(useRuntimeConfig() as Record<string, unknown>);
}

export interface PlaidCallOptions {
  readonly config: PlaidConfig;
  readonly signal?: AbortSignal;
  /** The fetch to use (tests inject it). */
  readonly fetch?: typeof fetch;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** POST `body` to a Plaid path; the parsed JSON object, or a PlaidFailure. */
export async function plaidPost(path: string, body: Obj, opts: PlaidCallOptions): Promise<Obj> {
  const doFetch = opts.fetch ?? fetch;
  const res = await doFetch(`${PLAID_BASE_URLS[opts.config.env]}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "PLAID-CLIENT-ID": opts.config.clientId,
      "PLAID-SECRET": opts.config.secret,
      "Plaid-Version": PLAID_API_VERSION,
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!res.ok) {
    let code: string | null = null;
    try {
      const err = (await res.json()) as unknown;
      const c = isObj(err) && typeof err.error_code === "string" ? err.error_code : null;
      code = c && KNOWN_CODES.has(c) ? c : null;
    } catch {
      // Not JSON: the status alone decides.
    }
    if (res.status === 401 || res.status === 403 || (res.status === 400 && code && AUTH_CODES.has(code))) {
      throw plaidFailure("provider_auth", code);
    }
    throw plaidFailure("provider_down", code);
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw plaidFailure("provider_down");
  }
  if (!isObj(json)) throw plaidFailure("provider_down");
  return json;
}

const objects = <T>(v: unknown): T[] => {
  if (!Array.isArray(v)) throw plaidFailure("provider_down");
  return v.filter(isObj) as unknown as T[];
};

function accountsOf(v: unknown): BankAccountInfo[] {
  return objects<BankAccountInfo>(v).filter((a) => typeof a.account_id === "string" && a.account_id);
}

function transactionsOf(v: unknown): PlaidTransaction[] {
  return objects<PlaidTransaction>(v).filter((t) => typeof t.transaction_id === "string" && typeof t.account_id === "string");
}

export type PlaidAdapterOptions = PlaidCallOptions;

/** One bank connection's adapter: `accessToken` is the Item's, opened from the sealed row. */
export function plaidAdapter(accessToken: string, opts: PlaidAdapterOptions): BankFeedAdapter {
  const call = (path: string, body: Obj = {}) => plaidPost(path, { access_token: accessToken, ...body }, opts);
  return {
    provider: "plaid",
    category: "bank_feed",
    async test(): Promise<ConnectionTestResult> {
      try {
        await call("/item/get");
        return { ok: true };
      } catch (e) {
        const reason = failureReasonOf(e);
        return {
          ok: false,
          reason,
          detail: reason === "provider_auth" ? "Plaid says the bank needs to be signed in to again." : "Plaid didn't answer properly.",
        };
      }
    },
    async listAccounts() {
      return accountsOf((await call("/accounts/get")).accounts);
    },
    async syncTransactions(cursor): Promise<BankSyncPage> {
      const r = await call("/transactions/sync", {
        ...(cursor ? { cursor } : {}),
        count: PLAID_SYNC_COUNT,
        options: { include_personal_finance_category: true },
      });
      if (typeof r.next_cursor !== "string" || typeof r.has_more !== "boolean") throw plaidFailure("provider_down");
      return {
        added: transactionsOf(r.added),
        modified: transactionsOf(r.modified),
        removed: objects<{ transaction_id?: unknown }>(r.removed).flatMap((x) => (typeof x.transaction_id === "string" ? [x.transaction_id] : [])),
        accounts: accountsOf(r.accounts),
        nextCursor: r.next_cursor,
        hasMore: r.has_more,
      };
    },
    async removeItem() {
      await call("/item/remove");
    },
  };
}
