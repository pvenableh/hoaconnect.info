/**
 * The bank-feed sync (docs/spec-bank-accounts.md §5, "The sync"; Decided 3):
 * `syncConnection(row)` pulls one connection's `/transactions/sync` pages and
 * writes them; `syncAll()` is the daily cron's body (GET /api/bank/sync).
 *
 * One connection, in order:
 *   1. Inside `withConnection` (25 s), read pages from the saved cursor until
 *      `hasMore` is false, at most SYNC_MAX_PAGES. Only adapter calls run in
 *      there, so a Directus failure is never written on the row as the bank's.
 *      TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION drops the pages read so
 *      far and restarts once from the saved cursor.
 *   2. Create the accounts the bank names that the org does not have yet.
 *   3. Per page: one read of the stored rows it names (`external_id` `_in`,
 *      chunked), `applySyncPage`, then one `createItems` and one
 *      `updateItemsBatch`. A removed row gets `removed_at`; a deposit or
 *      expense match it had is dropped; a transfer it confirmed is not
 *      touched (the feed flags it "no longer at the bank").
 *   4. Account balances.
 *   5. Last, `sync_cursor` and `last_synced_at` on the connection. A crash
 *      before that re-reads the same pages next time; the stored-row lookup
 *      (and the unique `external_id`) makes the rerun write no duplicate.
 *
 * `runSync(row)` wraps it for the cron and "Sync now" (docs/spec-bank-feed-
 * stripe.md §6), for every provider:
 *   - `syncing_since` is the lock: a run under SYNC_LOCK_STALE_MS old is left
 *     alone, an older one (a crashed run) is taken over. Released with the
 *     cursor write, or in `finally` when the run fails.
 *   - `last_attempt_at` is set when the run starts, so "Sync now"'s ten-minute
 *     floor holds after a failed run too.
 *   - "Sync now" asks a provider with `refresh` for transactions and balances
 *     first, then syncs what is there; the webhook brings the rest.
 * Balances (plan Q4): a provider with `refresh` (Stripe, 10 cents a call) is
 * asked for balances only when the newest `balance_at` of the accounts it
 * named is over a week old, and on "Sync now". Its `balance_at` is the
 * provider's own read time, never the sync's.
 *
 * Before `pnpm create:bank` is applied, Directus answers FORBIDDEN for the
 * new collection and fields (even to the app token): `syncAll` logs once and
 * returns `schemaMissing`, writing nothing.
 *
 * Nothing from the bank's answer is logged; secrets never leave
 * withConnection.
 */
import { featureIsOn } from "#core/shared/features/feature-state";
import * as sdk from "@directus/sdk";
import type { BankAccountInfo, BankFeedAdapter, BankRefreshFeature, BankSyncPage, ConnectionAdapter } from "#core/shared/connections/categories";
import { applySyncPage, toAccountDraft, type StoredTransaction, type TransactionDraft } from "#core/shared/bank/plaid-map";
import { CONNECTION_SECRET_FIELDS, withConnection, type SealedConnectionRow } from "#core/server/connections/call";
import { isMutationDuringPagination } from "#core/server/connections/plaid";
import { payeeKey } from "#core/shared/bank/payee-key";
import { classifyAfterImport } from "#core/server/utils/payee-classify";
import { postLedgerSafely } from "#core/server/utils/ledger-post";
import { demoBankExternalId } from "#core/shared/bank/demo-ids";
import type { ConnectionKeys } from "#core/server/utils/connection-secrets";

/** The sync's provider budget (spec §5 step 1). */
export const SYNC_TIMEOUT_MS = 25_000;
/** Pages per run; the rest is taken next run from the cursor saved after them. */
export const SYNC_MAX_PAGES = 20;
/** The cron skips a connection synced more recently than this. */
export const SYNC_MIN_AGE_MS = 6 * 60 * 60 * 1000;
/** Ids per `_in` read: keeps the REST query string short. */
export const LOOKUP_CHUNK = 150;

/** A `syncing_since` younger than this is a run in progress; an older one crashed and is taken over. */
export const SYNC_LOCK_STALE_MS = 10 * 60 * 1000;
/** "Sync now" at most once per this, counted from the last attempt (a failed one too). */
export const SYNC_NOW_MIN_MS = 10 * 60 * 1000;
/** A provider with `refresh` is asked for balances when the newest is older than this (plan Q4: weekly). */
export const BALANCE_REFRESH_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export const SYNC_ROW_FIELDS = [...CONNECTION_SECRET_FIELDS, "sync_cursor", "last_synced_at", "syncing_since", "last_attempt_at"] as const;

export interface SyncRow extends SealedConnectionRow {
  readonly sync_cursor?: string | null;
  readonly last_synced_at?: string | null;
  readonly syncing_since?: string | null;
  readonly last_attempt_at?: string | null;
}

export interface SyncOptions {
  readonly now?: () => Date;
  /** Connections keys; the runtime's by default. */
  readonly keys?: ConnectionKeys;
  readonly timeoutMs?: number;
}

interface ConnectionSyncOptions extends SyncOptions {
  /** Ask the provider for these before reading (a provider without `refresh` skips this). */
  readonly refresh?: readonly BankRefreshFeature[];
  /** Clear `syncing_since` in the cursor write (runSync holds the lock). */
  readonly releaseLock?: boolean;
}

export interface SyncResult {
  readonly connectionId: string;
  readonly pages: number;
  readonly created: number;
  readonly updated: number;
  readonly removed: number;
  readonly accountsCreated: number;
  /** Mutation during pagination restarted the read. */
  readonly restarted: boolean;
  /** SYNC_MAX_PAGES was reached: the next run continues from the saved cursor. */
  readonly more: boolean;
  /** Balances were asked of the provider (on request, or a week old); they arrive by webhook or the next run. */
  readonly balanceAsked?: boolean;
}

const MATCH_FIELDS = ["deposit", "expense"] as const;
const TX_FIELDS = [
  "id", "external_id", "account", "pending_external_id", "date", "amount", "name", "merchant", "category_hint", "pending",
  "removed_at", "match_kind",
] as const;

type StoredRow = { id: string; external_id: string; removed_at?: string | null; match_kind?: string | null } & Record<string, unknown>;

const directus = () => getTypedDirectus();
const updateItemsBatch = (collection: string, data: Array<Record<string, unknown>>) => (sdk as any).updateItemsBatch(collection, data);

const orgIdOf = (row: SealedConnectionRow): string => {
  const o = row.organization;
  return (typeof o === "string" ? o : o?.id) ?? "";
};
const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v) || null;

/** Directus's answer for a collection or field it does not have (bank schema not applied). */
export function isSchemaMissing(e: unknown): boolean {
  const err = e as { errors?: Array<{ extensions?: { code?: string } }>; response?: { status?: number } } | null;
  return err?.errors?.[0]?.extensions?.code === "FORBIDDEN" || err?.response?.status === 403;
}

const chunks = <T>(xs: readonly T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

/** Every page after `cursor`, restarting once on mutation during pagination. Adapter calls only. */
async function readPages(adapter: BankFeedAdapter, saved: string | null): Promise<{ pages: BankSyncPage[]; restarted: boolean; more: boolean }> {
  let restarted = false;
  for (;;) {
    const pages: BankSyncPage[] = [];
    let cursor = saved;
    try {
      for (;;) {
        const page = await adapter.syncTransactions(cursor);
        pages.push(page);
        cursor = page.nextCursor;
        if (!page.hasMore) return { pages, restarted, more: false };
        if (pages.length >= SYNC_MAX_PAGES) return { pages, restarted, more: true };
      }
    } catch (e) {
      if (!restarted && isMutationDuringPagination(e)) {
        restarted = true;
        continue;
      }
      throw e;
    }
  }
}

/**
 * The stored rows (any account of the org) a page names, by `external_id`.
 *
 * A pending row that was posted now carries the posted id. Replaying the page
 * that first added it (a rerun from an older cursor after a crash) would store
 * it again, so a pending id that a stored row was posted from counts as
 * stored, for `added` only: it is never modified or removed through the
 * posted row.
 */
async function storedFor(orgId: string, page: BankSyncPage): Promise<Map<string, StoredRow>> {
  const byExternal = new Map<string, StoredRow>();
  const postedFrom = new Map<string, StoredRow>();
  for (const part of chunks([...new Set(pageIds(page))], LOOKUP_CHUNK)) {
    const rows = (await directus().request(
      sdk.readItems("bank_transactions" as any, {
        filter: { _and: [{ organization: { _eq: orgId } }, { _or: [{ external_id: { _in: part } }, { pending_external_id: { _in: part } }] }] },
        fields: TX_FIELDS as any,
        limit: -1,
      } as any)
    )) as unknown as StoredRow[];
    for (const r of rows ?? []) {
      byExternal.set(r.external_id, r);
      const p = r.pending_external_id as string | null | undefined;
      if (p && p !== r.external_id) postedFrom.set(p, r);
    }
  }
  const touched = new Set([...page.modified.map((t) => t.transaction_id), ...page.removed]);
  for (const t of page.added) {
    const id = t.transaction_id;
    const posted = postedFrom.get(id);
    if (posted && !byExternal.has(id) && !touched.has(id)) byExternal.set(id, posted);
  }
  return byExternal;
}

const pageIds = (page: BankSyncPage): string[] => [
  ...page.added.map((t) => t.transaction_id),
  ...page.added.flatMap((t) => (t.pending_transaction_id ? [t.pending_transaction_id] : [])),
  ...page.modified.map((t) => t.transaction_id),
  ...page.removed,
];

/** The writes for a removed row: marked, its deposit, expense or payout match dropped, a transfer left alone. */
export function removedData(row: StoredRow | undefined, at: string): Record<string, unknown> {
  const data: Record<string, unknown> = { removed_at: at };
  if (row && (row.match_kind === "deposit" || row.match_kind === "expense")) {
    data.match_kind = "none";
    for (const f of MATCH_FIELDS) data[f] = null;
    data.matched_by = null;
    data.matched_at = null;
  }
  // A payout match drops the same way; the payout reads as not at the bank from the row's side.
  if (row?.match_kind === "payout") Object.assign(data, { match_kind: "none", payout: null, payout_key: null, matched_by: null, matched_at: null });
  return data;
}

/** A demo page with every id stored under the community (./demo-ids.ts): the sample bank's ids are the same for every community. */
function scopedDemoPage(page: BankSyncPage, orgId: string): BankSyncPage {
  const s = (id: string) => demoBankExternalId(orgId, id);
  const tx = (t: BankSyncPage["added"][number]) => ({
    ...t,
    transaction_id: s(t.transaction_id),
    account_id: s(t.account_id),
    ...(t.pending_transaction_id ? { pending_transaction_id: s(t.pending_transaction_id) } : {}),
  });
  return {
    ...page,
    added: page.added.map(tx),
    modified: page.modified.map(tx),
    removed: page.removed.map(s),
    accounts: page.accounts.map((a) => ({ ...a, account_id: s(a.account_id) })),
  };
}

/** Sync one bank connection. Throws withConnection's 502/503/409 for a provider failure; writes nothing then. */
export async function syncConnection(row: SyncRow, opts: ConnectionSyncOptions = {}): Promise<SyncResult> {
  const now = opts.now ?? (() => new Date());
  const orgId = orgIdOf(row);
  const saved = row.sync_cursor || null;

  // 1. The bank, and nothing else, inside withConnection.
  const read = await withConnection(
    row,
    async (a: ConnectionAdapter) => {
      if (a.category !== "bank_feed") throw new Error("not a bank feed");
      const refreshable = typeof a.refresh === "function";
      if (refreshable) for (const f of opts.refresh ?? []) await a.refresh!(f);
      const read = await readPages(a, saved);
      const named = new Set(read.pages.flatMap((p) => p.accounts.map((x) => x.account_id)));
      const used = read.pages.flatMap((p) => [...p.added, ...p.modified].map((t) => t.account_id));
      // A transaction on an account no page described: ask for the list once.
      const listed = used.some((id) => !named.has(id)) ? await a.listAccounts() : [];
      return { ...read, listed, refreshable };
    },
    { timeoutMs: opts.timeoutMs ?? SYNC_TIMEOUT_MS, now, keys: opts.keys }
  );
  const { restarted, more, refreshable } = read;
  const demo = row.provider === "demo";
  const pages = demo ? read.pages.map((p) => scopedDemoPage(p, orgId)) : read.pages;
  const listed = demo ? read.listed.map((a) => ({ ...a, account_id: demoBankExternalId(orgId, a.account_id) })) : read.listed;
  const at = now().toISOString();

  // The latest description of each account the bank named.
  const bankAccounts = new Map<string, BankAccountInfo>();
  for (const a of listed) bankAccounts.set(a.account_id, a);
  for (const p of pages) for (const a of p.accounts) bankAccounts.set(a.account_id, a);

  // 2. The org's accounts, and the ones it does not have yet.
  const accountIds = new Map<string, string>();
  const stored = bankAccounts.size
    ? ((await directus().request(
        sdk.readItems("bank_accounts" as any, {
          filter: { _and: [{ organization: { _eq: orgId } }, { external_id: { _in: [...bankAccounts.keys()] } }] },
          fields: ["id", "external_id", "connection", "status", "balance_at"] as any,
          limit: -1,
        } as any)
      )) as unknown as Array<{ id: string; external_id: string; connection?: unknown; status?: string | null; balance_at?: string | null }>)
    : [];
  for (const s of stored ?? []) accountIds.set(s.external_id, s.id);
  const toCreate = [...bankAccounts.values()].filter((a) => !accountIds.has(a.account_id));
  if (toCreate.length) {
    const created = (await directus().request(
      sdk.createItems(
        "bank_accounts" as any,
        // A new account holds no fund yet, which reads as Operating: owners see its balance (Decided 2).
        toCreate.map((a) => ({ ...toAccountDraft(a), organization: orgId, connection: row.id, owner_visible: true, balance_at: balanceAtOf(a, at, refreshable) })) as any,
        { fields: ["id", "external_id"] } as any
      )
    )) as unknown as Array<{ id: string; external_id: string }>;
    for (const c of created ?? []) accountIds.set(c.external_id, c.id);
  }

  // 3. The pages, in order.
  let created = 0;
  let updated = 0;
  let removed = 0;
  for (const page of pages) {
    const existing = await storedFor(orgId, page);
    const writes = applySyncPage(existing as ReadonlyMap<string, StoredTransaction>, { added: [...page.added], modified: [...page.modified], removed: [...page.removed] }, accountIds);
    if (writes.creates.length) {
      await directus().request(
        sdk.createItems("bank_transactions" as any, writes.creates.map((d: TransactionDraft) => ({ ...d, organization: orgId, payee_key: payeeKey(d) })) as any, { fields: ["id"] } as any)
      );
      created += writes.creates.length;
    }
    const byId = new Map<string, StoredRow>([...existing.values()].map((r) => [r.id, r]));
    const batch = new Map<string, Record<string, unknown>>();
    for (const u of writes.updates) {
      // The key follows the bank's wording (spec §2.3): refreshed when name or merchant is rewritten.
      const rekey = "name" in u.data || "merchant" in u.data ? { payee_key: payeeKey({ ...byId.get(u.id), ...u.data } as { name?: string | null; merchant?: string | null }) } : {};
      batch.set(u.id, { ...(batch.get(u.id) ?? {}), ...u.data, ...rekey });
    }
    for (const id of writes.removedIds) batch.set(id, { ...(batch.get(id) ?? {}), ...removedData(byId.get(id), at) });
    if (batch.size) {
      await directus().request(updateItemsBatch("bank_transactions", [...batch].map(([id, data]) => ({ id, ...data }))));
    }
    updated += writes.updates.length;
    removed += writes.removedIds.length;
  }

  // 4. Balances of the accounts that were already stored (new ones were created with theirs).
  // A provider that reads balances on request only (`refresh`) and gave no read time has none to store.
  const balanceAts: Array<string | null> = toCreate.map((a) => balanceAtOf(a, at, refreshable));
  const balances = (stored ?? []).flatMap((s) => {
    const a = bankAccounts.get(s.external_id);
    if (!a) return [];
    const d = toAccountDraft(a);
    const balanceAt = balanceAtOf(a, at, refreshable);
    balanceAts.push(balanceAt ?? s.balance_at ?? null);
    const relink = {
      // A re-linked account comes back under this connection.
      ...(idOf(s.connection) !== row.id ? { connection: row.id } : {}),
      ...(s.status === "disconnected" ? { status: "active" } : {}),
    };
    if (!balanceAt) return Object.keys(relink).length ? [{ id: s.id, ...relink }] : [];
    return [{ id: s.id, balance_current: d.balance_current, balance_available: d.balance_available, balance_at: balanceAt, ...relink }];
  });
  if (balances.length) await directus().request(updateItemsBatch("bank_accounts", balances));

  // 5. The cursor, only after every page is written.
  const next = pages.length ? pages[pages.length - 1]!.nextCursor : saved;
  await directus().request(
    sdk.updateItem(
      "hoa_connections" as any,
      row.id,
      { sync_cursor: next, last_synced_at: at, ...(opts.releaseLock ? { syncing_since: null } : {}) } as any,
      { fields: ["id"] } as any
    )
  );

  // Bank rows moved: let the fund ledger catch up (a failure is logged, never thrown).
  if (created || updated || removed) await postLedgerSafely(orgId);

  // 6. The weekly balance ask (plan Q4), when this run did not already ask.
  let balanceAsked = refreshable && (opts.refresh ?? []).includes("balance");
  if (refreshable && !balanceAsked && balanceAts.length && balancesStale(balanceAts, now())) {
    balanceAsked = await askBalances(row, at, opts);
  }

  return { connectionId: row.id, pages: pages.length, created, updated, removed, accountsCreated: toCreate.length, restarted, more, ...(refreshable ? { balanceAsked } : {}) };
}

/**
 * The `balance_at` to store for an account: the provider's read time when it
 * gives one; else the sync's time, except for a provider that reads balances
 * on request only (`refresh`), whose balance is as old as its last refresh.
 */
function balanceAtOf(a: BankAccountInfo, at: string, refreshable: boolean): string | null {
  if (a.balance_as_of) return a.balance_as_of;
  return refreshable ? null : at;
}

/** Whether the newest balance is over a week old (or there is none). */
export function balancesStale(balanceAts: ReadonlyArray<string | null | undefined>, now: Date): boolean {
  const times = balanceAts.map((b) => (b ? Date.parse(b) : Number.NaN)).filter((t) => !Number.isNaN(t));
  return !times.length || now.getTime() - Math.max(...times) > BALANCE_REFRESH_AGE_MS;
}

/** Ask for balances after a sync. A failure is logged with our reason only and leaves the sync's writes standing; the next run asks again. */
async function askBalances(row: SyncRow, at: string, opts: SyncOptions): Promise<boolean> {
  try {
    // The row as the sync left it, so a success writes no second `last_ok_at`.
    const fresh = { ...row, last_ok_at: at, last_error: null, status: row.status === "failing" ? "active" : row.status };
    await withConnection(
      fresh,
      async (a: ConnectionAdapter) => {
        if (a.category === "bank_feed" && a.refresh) await a.refresh("balance");
      },
      { timeoutMs: opts.timeoutMs ?? SYNC_TIMEOUT_MS, now: opts.now, keys: opts.keys }
    );
    return true;
  } catch (e) {
    console.warn(`[bank-sync] ${row.id}: balance refresh not asked (${String((e as { data?: { reason?: unknown } })?.data?.reason ?? "error")})`);
    return false;
  }
}

const timeOf = (v: string | null | undefined): number => (v ? Date.parse(v) : Number.NaN);

/** Whether another run holds the connection: `syncing_since` set and under SYNC_LOCK_STALE_MS old. */
export function syncLockHeld(row: { syncing_since?: string | null }, now: Date): boolean {
  const since = timeOf(row.syncing_since);
  return !Number.isNaN(since) && now.getTime() - since < SYNC_LOCK_STALE_MS;
}

/** Milliseconds until "Sync now" may run: from the last attempt (failed or not), else the last sync. */
export function syncNowWaitMs(row: { last_attempt_at?: string | null; last_synced_at?: string | null }, now: Date): number {
  const last = Math.max(...[timeOf(row.last_attempt_at), timeOf(row.last_synced_at)].filter((t) => !Number.isNaN(t)), Number.NEGATIVE_INFINITY);
  return Number.isFinite(last) ? Math.max(0, SYNC_NOW_MIN_MS - (now.getTime() - last)) : 0;
}

export type RunSyncOutcome =
  | { readonly ran: true; readonly result: SyncResult }
  | { readonly ran: false; readonly reason: "locked" | "too_soon"; readonly retryAfterSeconds: number };

/**
 * One connection under the lock (module doc). `manual` is "Sync now": the
 * floor applies, and a provider with `refresh` is asked for transactions and
 * balances first. Throws what syncConnection throws, after releasing the lock.
 */
export async function runSync(row: SyncRow, opts: SyncOptions & { manual?: boolean } = {}): Promise<RunSyncOutcome> {
  const now = opts.now ?? (() => new Date());
  const t = now();
  if (opts.manual) {
    const wait = syncNowWaitMs(row, t);
    if (wait > 0) return { ran: false, reason: "too_soon", retryAfterSeconds: Math.ceil(wait / 1000) };
  }
  if (syncLockHeld(row, t)) {
    const left = SYNC_LOCK_STALE_MS - (t.getTime() - timeOf(row.syncing_since));
    return { ran: false, reason: "locked", retryAfterSeconds: Math.max(1, Math.ceil(left / 1000)) };
  }

  const at = t.toISOString();
  const lock = (data: Record<string, unknown>) =>
    directus().request(sdk.updateItem("hoa_connections" as any, row.id, data as any, { fields: ["id"] } as any));
  await lock({ syncing_since: at, last_attempt_at: at });
  try {
    const result = await syncConnection(
      { ...row, syncing_since: at, last_attempt_at: at },
      { ...opts, releaseLock: true, ...(opts.manual ? { refresh: ["transactions", "balance"] as const } : {}) }
    );
    // The assistant looks at new payees when the community set it to automatic; never fails the sync.
    await classifyAfterImport(orgIdOf(row), result.created);
    return { ran: true, result };
  } catch (e) {
    // Released here; a release that fails too leaves a lock the next run takes over once stale.
    await lock({ syncing_since: null }).catch(() => console.warn(`[bank-sync] ${row.id}: lock not released`));
    throw e;
  }
}

export interface SyncAllResult {
  readonly dry: boolean;
  /** The bank schema is not applied: nothing was read or written. */
  readonly schemaMissing: boolean;
  readonly eligible: number;
  readonly skipped: number;
  readonly synced: number;
  readonly failed: number;
  readonly results: ReadonlyArray<SyncResult | { connectionId: string; error: string }>;
}

type CronRow = SyncRow & { organization: { id?: string | null; modules?: unknown; feature_locks?: unknown } | string | null };

/** Whether the cron should sync this connection now. */
export function dueForSync(row: { last_synced_at?: string | null; organization?: unknown }, now: Date): boolean {
  const org = row.organization as { modules?: unknown; feature_locks?: unknown } | null;
  if (!org || typeof org !== "object" || !featureIsOn({ modules: org.modules, feature_locks: org.feature_locks }, "bank_feed")) return false;
  const last = row.last_synced_at ? Date.parse(row.last_synced_at) : Number.NaN;
  return Number.isNaN(last) || now.getTime() - last >= SYNC_MIN_AGE_MS;
}

/**
 * The cron: every active `bank_feed` connection of an org with the feature
 * on (Track and its toggle), last synced over six hours ago, through
 * `runSync` (a held lock skips). One read for the
 * connections and their orgs. One connection failing does not stop the rest.
 * A dry run counts and calls nothing.
 */
export async function syncAll(opts: SyncOptions & { dry?: boolean } = {}): Promise<SyncAllResult> {
  const now = opts.now ?? (() => new Date());
  const dry = opts.dry === true;
  const empty = { dry, eligible: 0, skipped: 0, synced: 0, failed: 0, results: [] };

  let rows: CronRow[];
  try {
    rows = (await directus().request(
      sdk.readItems("hoa_connections" as any, {
        filter: { _and: [{ category: { _eq: "bank_feed" } }, { status: { _eq: "active" } }] },
        fields: [...SYNC_ROW_FIELDS.filter((f) => f !== "organization"), "organization.id", "organization.modules", "organization.feature_locks"] as any,
        sort: ["last_synced_at"] as any,
        limit: -1,
      } as any)
    )) as unknown as CronRow[];
  } catch (e) {
    if (isSchemaMissing(e)) {
      console.info("[bank-sync] bank schema not applied (pnpm create:bank); nothing to sync.");
      return { ...empty, schemaMissing: true };
    }
    throw e;
  }

  // A connection another run holds is skipped; a stale lock is taken over.
  const due = (rows ?? []).filter((r) => dueForSync(r, now()) && !syncLockHeld(r, now()));
  const skipped = (rows ?? []).length - due.length;
  if (dry) return { ...empty, schemaMissing: false, eligible: due.length, skipped };

  const results: Array<SyncResult | { connectionId: string; error: string }> = [];
  let synced = 0;
  let failed = 0;
  for (const row of due) {
    try {
      const run = await runSync(row, opts);
      if (!run.ran) continue; // taken by another run since the read
      results.push(run.result);
      synced++;
    } catch (e) {
      if (isSchemaMissing(e)) {
        console.info("[bank-sync] bank schema not applied (pnpm create:bank); stopping.");
        return { dry, schemaMissing: true, eligible: due.length, skipped, synced, failed, results };
      }
      // Our reason code only: withConnection's errors carry it, anything else is "error".
      const reason = String((e as { data?: { reason?: unknown } })?.data?.reason ?? "error");
      console.warn(`[bank-sync] ${row.id}: ${reason}`);
      results.push({ connectionId: row.id, error: reason });
      failed++;
    }
  }
  return { dry, schemaMissing: false, eligible: due.length, skipped, synced, failed, results };
}
