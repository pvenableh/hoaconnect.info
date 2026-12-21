/**
 * The QuickBooks Online adapter (docs/spec-quickbooks.md §5; plan §12 R2):
 * plain `fetch` against Intuit's documented REST API. It writes only through
 * `push` (docs/spec-quickbooks-push.md §5.1), which the sync worker alone uses.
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
 * Intuit's answer bodies are read for the entities only. The one exception is a
 * refused write: `PushRefused` carries Intuit's message (plain text, 200
 * characters) so a person can act on it. Tokens are never logged.
 */
import type {
  AccountingAdapter,
  AccountingChange,
  AccountingCompany,
  AccountingEntity,
  AccountingPush,
  AccountingRef,
  AccountingRows,
  ConnectionTestResult,
} from "#core/shared/connections/categories";
import { needsRefresh, refreshExpired, rotate, type QboTokens } from "#core/shared/quickbooks/oauth";
import type { QboWrite } from "#core/shared/quickbooks/push";
import { toQbo, type QboBody } from "#core/shared/quickbooks/to-qbo";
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

/** A write was sent and its answer never came: it may or may not have happened. */
export class OutcomeUnknown extends Error {
  /** QuickBooks answered a write with a 5xx: it may have made it, and it is struggling. */
  readonly serverError: boolean;
  constructor(serverError = false) {
    super("QuickBooks did not answer a write; it may or may not have been made");
    this.name = "OutcomeUnknown";
    this.serverError = serverError;
  }
}

/** QuickBooks refused a write. `code` is `closed_period`, `stale_token` or Intuit's own number. */
export class PushRefused extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "PushRefused";
    this.code = code;
  }
}

const REFUSAL_CODES: Readonly<Record<string, string>> = { "6210": "closed_period", "5010": "stale_token" };
/** Intuit's "Object Not Found". */
const NOT_FOUND_CODE = "610";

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
  /** `journal` if the sandbox shows `Transfer` does not work (spec §9). */
  readonly transferAs?: "transfer" | "journal";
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

  async function faultOf(res: Response): Promise<{ code: string; message: string }> {
    let first: Obj = {};
    try {
      const body: unknown = await res.json();
      if (isObj(body) && isObj(body.Fault)) first = rowsOf(body.Fault.Error)[0] ?? {};
    } catch {
      // No body to read: the status says enough.
    }
    const text = [first.Message, first.Detail].filter((s) => typeof s === "string" && s).join(": ");
    const code = typeof first.code === "string" ? first.code : String(res.status);
    return { code, message: text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) };
  }

  interface ApiOptions {
    /** A POST is a write: an answer that never comes is `OutcomeUnknown`. */
    readonly body?: Record<string, unknown>;
    /** A read of one record: answer null when QuickBooks has none. */
    readonly missingIsNull?: boolean;
  }

  async function api(path: string, params?: Record<string, string>): Promise<Obj>;
  async function api(path: string, params: Record<string, string>, o: ApiOptions & { missingIsNull: true }): Promise<Obj | null>;
  async function api(path: string, params: Record<string, string>, o: ApiOptions): Promise<Obj>;
  async function api(path: string, params: Record<string, string> = {}, o: ApiOptions = {}): Promise<Obj | null> {
    const writing = !!o.body;
    if (needsRefresh(tokens, now())) await refresh();
    let retried = false;
    for (;;) {
      const taken = limiter.take();
      if ("waitMs" in taken) throw new RateLimited(taken.waitMs);
      const url = `${base}/v3/company/${encodeURIComponent(tokens.realmId)}/${path}?${new URLSearchParams({ ...params, minorversion: QBO_MINOR_VERSION })}`;
      const bound = boundedSignal(opts.signal, timeoutMs);
      try {
        const headers: Record<string, string> = { authorization: `Bearer ${tokens.accessToken}`, accept: "application/json" };
        if (writing) headers["content-type"] = "application/json";
        let res: Response;
        try {
          res = await doFetch(url, writing ? { method: "POST", headers, body: JSON.stringify(o.body), signal: bound.signal } : { headers, signal: bound.signal });
        } catch (e) {
          if (writing) throw new OutcomeUnknown();
          throw e;
        }
        if (res.status === 401 && !retried) {
          retried = true;
          await refresh();
          continue;
        }
        const wait = retryAfterMs(res.status, res.headers);
        if (wait !== null) throw new RateLimited(wait);
        if (res.status === 401 || res.status === 403) throw qboFailure("provider_auth");
        if (!res.ok) {
          // A write answered 5xx may still have been made (a gateway timeout): never a plain failure.
          if (res.status >= 500 && writing) throw new OutcomeUnknown(true);
          if (res.status >= 500 || (!writing && !o.missingIsNull)) throw qboFailure("provider_down");
          const fault = await faultOf(res);
          if (o.missingIsNull && (res.status === 404 || fault.code === NOT_FOUND_CODE)) return null;
          if (writing) throw new PushRefused(REFUSAL_CODES[fault.code] ?? fault.code, fault.message);
          throw qboFailure("provider_down");
        }
        let json: unknown;
        try {
          json = await res.json();
        } catch {
          json = null;
        }
        // Accepted, but we cannot say what was made.
        if (!isObj(json)) {
          if (writing) throw new OutcomeUnknown();
          throw qboFailure("provider_down");
        }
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

  const refIn = (answer: Obj, entity: string): AccountingRef | null => {
    const row = answer[entity];
    return isObj(row) && typeof row.Id === "string" && row.Id ? { id: row.Id, syncToken: String(row.SyncToken ?? "0") } : null;
  };

  async function post({ entity, operation, body }: QboBody, requestId: string): Promise<AccountingRef> {
    const answer = await api(entity.toLowerCase(), { requestid: requestId, ...(operation ? { operation } : {}) }, { body });
    const made = refIn(answer, entity);
    if (!made) throw new OutcomeUnknown();
    return made;
  }

  /** Every row of a small list (accounts, departments). */
  async function listOf(entity: "Account" | "Department"): Promise<Obj[]> {
    const answer = await api("query", { query: `select * from ${entity} startposition 1 maxresults 1000` });
    return rowsOf((answer.QueryResponse as Obj | undefined)?.[entity]);
  }

  async function readRecord(entity: "Invoice" | "Payment", id: string, params: Record<string, string> = {}): Promise<Obj | null> {
    const answer = await api(`${entity.toLowerCase()}/${encodeURIComponent(id)}`, params, { missingIsNull: true });
    const row = answer?.[entity];
    return isObj(row) ? row : null;
  }

  const push: AccountingPush = {
    write: (record: QboWrite, { requestId }) => post(toQbo(record, { transferAs: opts.transferAs }), requestId),
    update: (record, ref, { requestId }) => post(toQbo(record, { ref, transferAs: opts.transferAs }), requestId),
    async voidInvoice(ref, { requestId }) {
      await post(toQbo({ entity: "InvoiceVoid", note: "" }, { ref }), requestId);
    },
    async readOne(entity, id) {
      const row = await readRecord(entity, id);
      return row ? refIn({ [entity]: row }, entity) : null;
    },
    async invoiceLink(id) {
      const link = (await readRecord("Invoice", id, { include: "invoiceLink" }))?.InvoiceLink;
      return typeof link === "string" && link.startsWith("https://") ? link : null;
    },
    async accounts() {
      return (await listOf("Account")).map((a) => ({ id: String(a.Id ?? ""), name: String(a.FullyQualifiedName ?? a.Name ?? ""), type: String(a.AccountType ?? ""), active: a.Active !== false }));
    },
    async departments() {
      return (await listOf("Department")).map((d) => ({ id: String(d.Id ?? ""), name: String(d.FullyQualifiedName ?? d.Name ?? "") }));
    },
    async preferences() {
      const prefs = (await api("preferences")).Preferences;
      const accounting = isObj(prefs) && isObj(prefs.AccountingInfoPrefs) ? prefs.AccountingInfoPrefs : {};
      return { classes: accounting.ClassTrackingPerTxn === true || accounting.ClassTrackingPerTxnLine === true, locations: accounting.TrackDepartments === true };
    },
  };

  return {
    push,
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
