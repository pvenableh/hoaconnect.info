/**
 * The Stripe Financial Connections bank-feed adapter
 * (docs/spec-bank-feed-stripe.md §5.2, §5.3). Built in the registry from the
 * sealed `{ mode, customer, accounts }` on `getStripeForMode(mode)`.
 *
 * `accounts` is sealed as one comma-joined string of `fca_` ids: sealed
 * credentials are a string map (connection-secrets.ts drops anything else).
 *
 * Every call races the withConnection signal (an abort rejects with an
 * AbortError, `provider_timeout` in call.ts). Stripe's errors are read only
 * for their status and code; nothing of their text is kept, logged or passed
 * on. Failures:
 *   - an account `inactive` or `disconnected` (read before listing: the list
 *     error on such an account has no code), or `resource_missing`:
 *     `provider_auth` (the row needs re-linking);
 *   - 401 / 403 (our key): `provider_down`, logged as configuration;
 *   - 429, 5xx, network, an answer not shaped as expected: `provider_down`.
 */
import type { BankFeedAdapter, BankRefreshFeature, BankSyncPage, ConnectionTestResult } from "#core/shared/connections/categories";
import type { ConnectionCredentials } from "#core/server/utils/connection-secrets";
import type { StripeMode } from "#core/shared/billing/stripe-mode";
import {
  type FcAccount,
  type FcTransaction,
  cursorText,
  fcPage,
  fcToPlaidAccount,
  parseCursor,
  utcDate,
} from "#core/shared/bank/stripe-fc-map";
import { ProviderFailure } from "./call";

/** Rows per transactions list call (Stripe's maximum). */
export const STRIPE_FC_PAGE_SIZE = 100;

type Obj = Record<string, unknown>;
type Call = (...args: any[]) => Promise<unknown>;

/** The part of the Stripe client the bank feed calls. A `Stripe` instance fits; tests pass a fake. */
export interface FcStripe {
  financialConnections: {
    accounts: { retrieve: Call; disconnect: Call; subscribe: Call; refresh: Call };
    transactions: { list: Call };
    sessions: { create: Call; retrieve: Call };
  };
  customers: { create: Call };
}

// ── Sealed credentials ──────────────────────────────────────────────────────

export interface FcSealed {
  readonly mode: StripeMode;
  readonly customer: string;
  readonly accounts: readonly string[];
}

export function fcCredentials(s: FcSealed): ConnectionCredentials {
  return { mode: s.mode, customer: s.customer, accounts: s.accounts.join(",") };
}

/** The sealed values, or null when they are not a stripe_fc row's. */
export function fcSealedOf(c: ConnectionCredentials | null | undefined): FcSealed | null {
  const mode = c?.mode;
  const customer = c?.customer;
  if ((mode !== "test" && mode !== "live") || typeof customer !== "string" || !customer.startsWith("cus_")) return null;
  const accounts = String(c?.accounts ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("fca_"));
  return { mode, customer, accounts };
}

// ── Errors ──────────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** Stripe's error as our failure. Only the status and code are read. */
export function fcFailure(e: unknown): unknown {
  if (e instanceof ProviderFailure) return e;
  const name = (e as { name?: unknown } | null)?.name;
  if (name === "AbortError" || name === "TimeoutError") return e;
  const err = isObj(e) ? e : {};
  const status = typeof err.statusCode === "number" ? err.statusCode : null;
  const code = typeof err.code === "string" ? err.code : null;
  if (code === "resource_missing" || status === 404) return new ProviderFailure("provider_auth");
  if (status === 401 || status === 403) {
    console.error("[stripe-fc] Stripe refused the platform key: a configuration problem, not the bank's.");
  }
  return new ProviderFailure("provider_down");
}

const abortError = () => Object.assign(new Error("aborted"), { name: "AbortError" });

/** `p`, or an AbortError as soon as `signal` aborts. */
export function raced<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

/** One Stripe call: raced against the signal, its failure mapped. */
export async function fcCall<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    return await raced(Promise.resolve().then(run), signal);
  } catch (e) {
    throw fcFailure(e);
  }
}

const accountOf = (v: unknown): FcAccount => {
  if (!isObj(v) || typeof v.id !== "string" || !v.id.startsWith("fca_")) throw new ProviderFailure("provider_down");
  return v as unknown as FcAccount;
};

const listOf = (v: unknown): { data: FcTransaction[]; has_more: boolean } => {
  if (!isObj(v) || !Array.isArray(v.data) || typeof v.has_more !== "boolean") throw new ProviderFailure("provider_down");
  return { data: v.data.filter(isObj) as unknown as FcTransaction[], has_more: v.has_more };
};

// ── The adapter ─────────────────────────────────────────────────────────────

export interface FcAdapterOptions {
  readonly stripe: FcStripe;
  readonly signal?: AbortSignal;
  /** Unix seconds now (tests pin it). */
  readonly now?: () => number;
}

export function stripeFcAdapter(sealed: FcSealed, opts: FcAdapterOptions): BankFeedAdapter {
  const fc = opts.stripe.financialConnections;
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  const call = <T>(run: () => Promise<T>) => fcCall(run, opts.signal);
  const retrieve = async (id: string) => accountOf(await call(() => fc.accounts.retrieve(id)));
  const ids = sealed.accounts;

  /** The account, refused as `provider_auth` when it is not active. */
  const activeAccount = async (id: string) => {
    const a = await retrieve(id);
    if (a.status !== "active") throw new ProviderFailure("provider_auth");
    return a;
  };

  return {
    provider: "stripe_fc",
    category: "bank_feed",

    async test(): Promise<ConnectionTestResult> {
      try {
        if (!ids.length) throw new ProviderFailure("provider_auth");
        await activeAccount(ids[0]!);
        return { ok: true };
      } catch (e) {
        const f = fcFailure(e);
        const reason = f instanceof ProviderFailure ? f.reason : "provider_timeout";
        return {
          ok: false,
          reason,
          detail: reason === "provider_auth" ? "Stripe says the bank needs to be connected again." : "Stripe didn't answer properly.",
        };
      }
    },

    async listAccounts() {
      const out = [];
      for (const id of ids) out.push(fcToPlaidAccount(await retrieve(id)));
      return out;
    },

    async syncTransactions(cursor): Promise<BankSyncPage> {
      const c = parseCursor(cursor);
      const empty: BankSyncPage = { added: [], modified: [], removed: [], accounts: [], nextCursor: cursorText({ ...c, run: null }), hasMore: false };
      if (!ids.length) return empty;
      const run = c.run && ids.includes(c.run.a) ? { ...c.run } : { a: ids[0]! };
      const account = await activeAccount(run.a);
      const next = (): BankSyncPage["nextCursor"] => cursorText(c);
      /** This account is read: on to the next one, or the pass ends. */
      const finish = (t: string | undefined) => {
        if (t) c.refs[run.a] = t;
        const at = ids.indexOf(run.a);
        c.run = at + 1 < ids.length ? { a: ids[at + 1]! } : null;
      };
      const page = (rows: FcTransaction[]): BankSyncPage => ({
        ...fcPage(rows),
        accounts: [fcToPlaidAccount(account)],
        nextCursor: next(),
        hasMore: c.run !== null,
      });

      if (!run.t) {
        const tr = account.transaction_refresh;
        if (!tr || tr.status !== "succeeded" || typeof tr.id !== "string" || !tr.id || tr.id === c.refs[run.a]) {
          // Nothing (new) to read: no rows, the ref kept.
          finish(undefined);
          return page([]);
        }
        run.t = tr.id;
      }
      const after = c.refs[run.a];
      const list = listOf(
        await call(() =>
          fc.transactions.list({
            account: run.a,
            limit: STRIPE_FC_PAGE_SIZE,
            ...(after ? { transaction_refresh: { after } } : {}),
            ...(run.s ? { starting_after: run.s } : {}),
          }),
        ),
      );
      const from = c.from[run.a];
      const rows = from
        ? list.data.filter((r) => typeof r.transacted_at === "number" && utcDate(r.transacted_at) >= from)
        : list.data;
      const last = list.data.at(-1)?.id;
      if (list.has_more && typeof last === "string" && last) c.run = { a: run.a, t: run.t, s: last };
      else finish(run.t);
      return page(rows);
    },

    async removeItem() {
      for (const id of ids) {
        try {
          await call(() => fc.accounts.disconnect(id));
        } catch (e) {
          // Already gone is fine: nothing is billing.
          if (!(e instanceof ProviderFailure && e.reason === "provider_auth")) throw e;
        }
      }
    },

    async refresh(feature: BankRefreshFeature) {
      const asked: string[] = [];
      const at = now();
      for (const id of ids) {
        const a = await retrieve(id);
        if (a.status !== "active") continue;
        const r = feature === "balance" ? a.balance_refresh : a.transaction_refresh;
        if (r?.status === "pending") continue;
        const ready = r?.next_refresh_available_at;
        if (typeof ready === "number" && ready > at) continue;
        await call(() => fc.accounts.refresh(id, { features: [feature] }));
        asked.push(id);
      }
      return { asked };
    },
  };
}
