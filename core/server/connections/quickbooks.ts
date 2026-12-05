/**
 * The QuickBooks Online adapter (docs/spec-quickbooks.md §5; plan §12 R2):
 * plain `fetch` against Intuit's documented REST API. Read-only: it has no
 * write method (the scope grants writes; v1 simply never makes one).
 *
 * Token handling, for every call:
 *   - refresh before the access token ends (`needsRefresh`), and once more on a
 *     401 (then one retry);
 *   - Intuit returns a NEW refresh token on every refresh and the old one stops
 *     working, so `rotate` takes it and `saveCredentials` reseals it BEFORE the
 *     new access token is used: a token that was not saved is never used;
 *   - `invalid_grant` (or an expired refresh token) is `provider_auth`: the
 *     link goes `failing` and an admin connects again.
 *
 * Limits: a per-realm limiter (500 a minute, 10 a second) is asked before every
 * call; a refusal or an Intuit 429 throws `RateLimited(waitMs)` for the sync
 * pass to stop on. Each fetch is aborted at 10 s (and by the call's signal).
 * Intuit's answer bodies are read for the entities only; nothing of their
 * text is kept, logged or thrown. Tokens are never logged.
 */
import type {
  AccountingAdapter,
  AccountingChange,
  AccountingCompany,
  AccountingEntity,
  AccountingRows,
  ConnectionTestResult,
} from "#core/shared/connections/categories";
import { needsRefresh, refreshExpired, rotate, type QboTokens } from "#core/shared/quickbooks/oauth";
import { DEFAULT_REALM_LIMITS, createRealmLimiter, retryAfterMs } from "#core/shared/quickbooks/rate-limit";
import type { ConnectionCredentials } from "#core/server/utils/connection-secrets";
import { failureReasonOf } from "./call";
import { QBO_FETCH_TIMEOUT_MS, boundedSignal, qboFailure, refreshTokens, type QuickbooksConfig } from "#core/server/quickbooks/oauth";

export const QBO_API_BASES = Object.freeze({
  sandbox: "https://sandbox-quickbooks.api.intuit.com",
  production: "https://quickbooks.api.intuit.com",
});
/** Pinned: answers change shape between minor versions. */
export const QBO_MINOR_VERSION = "75";

/** Thrown when the realm's limiter refuses or Intuit answers 429: try again in `waitMs`. */
export class RateLimited extends Error {
  constructor(readonly waitMs: number) {
    super(`QuickBooks is rate limited; retry in ${waitMs} ms`);
    this.name = "RateLimited";
  }
}

export interface QuickbooksAdapterOptions {
  readonly config: QuickbooksConfig;
  readonly signal?: AbortSignal;
  /** Reseal and write rotated credentials; throws when the write fails. */
  readonly saveCredentials: (next: ConnectionCredentials) => Promise<void>;
  /** The fetch to use (tests inject it). */
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
  /** Defaults to one limiter per realm for this process. */
  readonly limiter?: { take(): { ok: true } | { ok: false; waitMs: number } };
  readonly timeoutMs?: number;
}

const limiters = new Map<string, ReturnType<typeof createRealmLimiter>>();
function limiterFor(realmId: string) {
  let l = limiters.get(realmId);
  if (!l) limiters.set(realmId, (l = createRealmLimiter(DEFAULT_REALM_LIMITS)));
  return l;
}

/** Forget every realm's request history (tests: the limiters live as long as the process). */
export const resetRealmLimiters = (): void => limiters.clear();

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const rowsOf = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** The sealed credentials as tokens; a secret that is not QuickBooks' own is `provider_auth`. */
function tokensOf(c: ConnectionCredentials): QboTokens {
  if (!c.accessToken || !c.refreshToken || !c.realmId) throw qboFailure("provider_auth");
  return {
    accessToken: c.accessToken,
    refreshToken: c.refreshToken,
    accessExpiresAt: c.accessExpiresAt ?? "",
    refreshExpiresAt: c.refreshExpiresAt ?? "",
    realmId: c.realmId,
  };
}

/** One company's adapter. `credentials` are the opened secret. */
export function quickbooksAdapter(credentials: ConnectionCredentials, opts: QuickbooksAdapterOptions): AccountingAdapter {
  const now = opts.now ?? (() => new Date());
  const doFetch = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? QBO_FETCH_TIMEOUT_MS;
  let tokens = tokensOf(credentials);
  const limiter = opts.limiter ?? limiterFor(tokens.realmId);
  const base = QBO_API_BASES[opts.config.environment];

  let refreshing: Promise<void> | null = null;
  const refresh = (): Promise<void> => (refreshing ??= doRefresh().finally(() => (refreshing = null)));
  async function doRefresh(): Promise<void> {
    if (refreshExpired(tokens, now())) throw qboFailure("provider_auth");
    const resp = await refreshTokens(tokens.refreshToken, { config: opts.config, signal: opts.signal, fetch: doFetch, timeoutMs });
    const next = rotate(tokens, resp, now());
    // Sealed and written first: the new refresh token is the only one that works now.
    await opts.saveCredentials({ ...next });
    tokens = next;
  }

  async function api(path: string, params: Record<string, string> = {}): Promise<Obj> {
    if (needsRefresh(tokens, now())) await refresh();
    let retried = false;
    for (;;) {
      const taken = limiter.take();
      if ("waitMs" in taken) throw new RateLimited(taken.waitMs);
      const url = `${base}/v3/company/${encodeURIComponent(tokens.realmId)}/${path}?${new URLSearchParams({ ...params, minorversion: QBO_MINOR_VERSION })}`;
      const bound = boundedSignal(opts.signal, timeoutMs);
      try {
        const res = await doFetch(url, { headers: { authorization: `Bearer ${tokens.accessToken}`, accept: "application/json" }, signal: bound.signal });
        if (res.status === 401 && !retried) {
          retried = true;
          await refresh();
          continue;
        }
        const wait = retryAfterMs(res.status, res.headers);
        if (wait !== null) throw new RateLimited(wait);
        if (res.status === 401 || res.status === 403) throw qboFailure("provider_auth");
        if (!res.ok) throw qboFailure("provider_down");
        let json: unknown;
        try {
          json = await res.json();
        } catch {
          throw qboFailure("provider_down");
        }
        if (!isObj(json)) throw qboFailure("provider_down");
        return json;
      } finally {
        bound.done();
      }
    }
  }

  async function companyInfo(): Promise<AccountingCompany> {
    const info = (await api(`companyinfo/${encodeURIComponent(tokens.realmId)}`)).CompanyInfo;
    const name = isObj(info) && typeof info.CompanyName === "string" ? info.CompanyName : "";
    if (!name) throw qboFailure("provider_down");
    return { realmId: tokens.realmId, companyName: name };
  }

  return {
    provider: "quickbooks",
    category: "accounting",
    async test(): Promise<ConnectionTestResult> {
      try {
        await companyInfo();
        return { ok: true };
      } catch (e) {
        if (e instanceof RateLimited) return { ok: false, reason: "provider_down", detail: "QuickBooks asked us to slow down. Try again in a minute." };
        const reason = failureReasonOf(e);
        return {
          ok: false,
          reason,
          detail: reason === "provider_auth" ? "QuickBooks refused the saved connection. Connect it again." : "QuickBooks didn't answer properly.",
        };
      }
    },
    companyInfo,
    async query<E extends AccountingEntity>(entity: E, { where, startPosition, maxResults }: { where?: string | null; startPosition: number; maxResults: number }) {
      const clause = where ? ` where ${where}` : "";
      const q = `select * from ${entity}${clause} order by Id startposition ${Math.max(1, Math.floor(startPosition))} maxresults ${Math.max(1, Math.floor(maxResults))}`;
      const items = rowsOf(((await api("query", { query: q })).QueryResponse as Obj | undefined)?.[entity]) as unknown as AccountingRows[E][];
      // The count is asked once, on the first page; later pages know a lower bound (a full page means more).
      let total = startPosition - 1 + items.length + (items.length >= maxResults ? 1 : 0);
      if (startPosition <= 1) {
        const c = ((await api("query", { query: `select count(*) from ${entity}${clause}` })).QueryResponse as Obj | undefined)?.totalCount;
        if (typeof c === "number") total = c;
      }
      return { items, total };
    },
    async changedSince(entities, since) {
      const out: { [E in AccountingEntity]?: Array<AccountingChange<AccountingRows[E]>> } = {};
      for (const e of entities) out[e] = [] as any;
      if (!entities.length) return out;
      const r = await api("cdc", { entities: entities.join(","), changedSince: since });
      for (const resp of rowsOf(r.CDCResponse)) {
        for (const q of rowsOf(resp.QueryResponse)) {
          for (const entity of entities) {
            for (const item of rowsOf(q[entity])) {
              const id = String(item.Id ?? "");
              (out[entity] as any[]).push(item.status === "Deleted" && id ? { id, deleted: true } : item);
            }
          }
        }
      }
      return out;
    },
  };
}
