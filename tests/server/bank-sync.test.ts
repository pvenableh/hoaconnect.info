/**
 * The bank-feed sync (core/server/bank/sync.ts; docs/spec-bank-accounts.md §5,
 * §7): Plaid fixtures through an injected fetch (the global fetch is a trap),
 * and the demo adapter, over an in-memory Directus.
 *
 * - a crash before the cursor is saved, then a rerun, writes no duplicate;
 * - the cursor is the last write, after every page;
 * - mutation during pagination restarts once from the saved cursor;
 * - removed rows are marked, lose a deposit or expense match, keep a transfer;
 * - an auth failure sets the connection `failing` and writes nothing else;
 * - the cron skips orgs below Track and recent syncs, and no-ops (200) before
 *   the bank schema is applied.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ cmd: "read", collection, query }),
  createItems: (collection: string, items: any[]) => ({ cmd: "create", collection, items }),
  createItem: (collection: string, item: any) => ({ cmd: "create", collection, items: [item] }),
  updateItem: (collection: string, id: string, data: any) => ({ cmd: "update", collection, id, data }),
  updateItemsBatch: (collection: string, items: any[]) => ({ cmd: "batch", collection, items }),
}));

const { connectionKeysFrom, sealCredentials } = await import("#core/server/utils/connection-secrets");
const { registerAdapter } = await import("#core/server/connections/index");
const { plaidAdapter } = await import("#core/server/connections/plaid");
const { syncAll, syncConnection, SYNC_ROW_FIELDS, dueForSync } = await import("#core/server/bank/sync");
const { runSync, syncLockHeld, syncNowWaitMs, balancesStale, SYNC_LOCK_STALE_MS, SYNC_NOW_MIN_MS, BALANCE_REFRESH_AGE_MS } = await import("#core/server/bank/sync");

const fixture = (name: string): any => JSON.parse(readFileSync(resolve(__dirname, "../fixtures/plaid", `${name}.json`), "utf8"));

const NOW = new Date("2026-12-05T11:15:00.000Z");
const now = () => NOW;
const ORG = "org-track";
const KEYS = connectionKeysFrom(randomBytes(32).toString("base64"));
const CONFIG = { clientId: "client-fixture", secret: "secret-fixture-do-not-log", env: "sandbox" as const, redirectUri: "" };

// ---- an in-memory Directus -------------------------------------------------

type Row = Record<string, any>;
let db: Record<string, Row[]> = {};
let log: string[] = [];
let seq = 0;
/** Throw on the write whose log label matches (once). */
let crashOn: { label: string; nth: number } | null = null;
let schemaMissing = false;

const UNIQUE: Record<string, string> = { bank_accounts: "external_id", bank_transactions: "external_id" };

function matches(row: Row, filter: any): boolean {
  if (!filter) return true;
  if (filter._and) return filter._and.every((f: any) => matches(row, f));
  if (filter._or) return filter._or.some((f: any) => matches(row, f));
  return Object.entries(filter).every(([field, cond]: [string, any]) => {
    const raw = row[field];
    const v = raw && typeof raw === "object" ? raw.id : raw;
    if ("_eq" in cond) return v === cond._eq;
    if ("_in" in cond) return cond._in.includes(v);
    throw new Error(`filter ${JSON.stringify(cond)} not faked`);
  });
}

function shape(collection: string, row: Row, fields: string[]): Row {
  const out: Row = {};
  for (const f of fields) {
    const [head, sub] = f.split(".");
    if (sub) {
      const org = db.hoa_organizations!.find((o) => o.id === row[head!]);
      out[head!] = { ...(out[head!] ?? {}), [sub]: org?.[sub] ?? null };
    } else out[f] = row[f] ?? null;
  }
  return out;
}

function write(label: string) {
  log.push(label);
  if (crashOn && label === crashOn.label && --crashOn.nth === 0) {
    crashOn = null;
    throw new Error("crash");
  }
}

const forbidden = () => Object.assign(new Error("forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });

vi.stubGlobal("getTypedDirectus", () => ({
  request: async (cmd: any) => {
    const table = (db[cmd.collection] ??= []);
    if (schemaMissing && (cmd.collection.startsWith("bank_") || (cmd.cmd === "read" && cmd.query.fields.includes("sync_cursor")))) throw forbidden();
    switch (cmd.cmd) {
      case "read":
        log.push(`read:${cmd.collection}`);
        return table.filter((r) => matches(r, cmd.query.filter)).map((r) => shape(cmd.collection, r, cmd.query.fields));
      case "create": {
        write(`create:${cmd.collection}`);
        const key = UNIQUE[cmd.collection];
        const made = cmd.items.map((i: Row) => {
          if (key && table.some((r) => r[key] === i[key])) throw new Error(`unique ${key} ${i[key]}`);
          const row = { id: `${cmd.collection}-${++seq}`, ...(cmd.collection.startsWith("bank_") ? { match_kind: "none", removed_at: null } : {}), ...i };
          table.push(row);
          return row;
        });
        return made.map((r: Row) => ({ id: r.id, external_id: r.external_id }));
      }
      case "update": {
        write(`update:${cmd.collection}`);
        const found = table.find((r) => r.id === cmd.id);
        if (!found) return null; // Directus answers 204 for a missing item
        Object.assign(found, cmd.data);
        return { id: cmd.id };
      }
      case "batch": {
        write(`batch:${cmd.collection}`);
        for (const { id, ...data } of cmd.items) Object.assign(table.find((r) => r.id === id)!, data);
        return cmd.items.map((i: Row) => ({ id: i.id }));
      }
    }
    throw new Error(`unknown ${cmd.cmd}`);
  },
}));

// ---- Plaid, through an injected fetch ---------------------------------------

let syncCalls: Array<string | undefined> = [];
type Answer = { status?: number; body: unknown };
let answer: (cursor: string | undefined, n: number) => Answer;

const FIXTURE_PAGES: Record<string, string> = { undefined: "transactions-sync-1", "cursor-fixture-1": "transactions-sync-2", "cursor-fixture-2": "transactions-sync-3" };
const fixturePages = (cursor: string | undefined): Answer => ({ body: fixture(FIXTURE_PAGES[String(cursor)]!) });

const fakeFetch = (async (url: string, init?: RequestInit) => {
  const path = new URL(String(url)).pathname;
  const body = JSON.parse(String(init?.body ?? "{}"));
  let r: Answer;
  if (path === "/transactions/sync") {
    syncCalls.push(body.cursor);
    r = answer(body.cursor, syncCalls.length);
  } else if (path === "/accounts/get") r = { body: fixture("accounts-get") };
  else throw new Error(`unexpected path ${path}`);
  return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;

let restore: () => void = () => {};
const realFetch = globalThis.fetch;

function connection(id: string, org: string, provider: "plaid" | "demo", extra: Row = {}): Row {
  const creds = provider === "plaid" ? { accessToken: "access-sandbox-fixture-0001", itemId: "item-fixture-0001" } : {};
  return {
    id,
    organization: org,
    category: "bank_feed",
    provider,
    label: id,
    status: "active",
    secret: sealCredentials(creds, org, KEYS).sealed,
    settings: null,
    last_ok_at: null,
    last_error: null,
    sync_cursor: null,
    last_synced_at: null,
    ...extra,
  };
}

const conn = (id = "c-plaid") => {
  const row = db.hoa_connections!.find((c) => c.id === id)!;
  return Object.fromEntries(SYNC_ROW_FIELDS.map((f) => [f, row[f] ?? null])) as any;
};
const sync = (id = "c-plaid") => syncConnection(conn(id), { now, keys: KEYS });
const txs = () => db.bank_transactions ?? [];
const byExt = (ext: string) => txs().find((t) => t.external_id === ext);
const externals = () => txs().map((t) => t.external_id).sort();

beforeEach(() => {
  seq = 0;
  log = [];
  crashOn = null;
  schemaMissing = false;
  syncCalls = [];
  answer = fixturePages;
  db = {
    hoa_organizations: [
      { id: ORG, modules: { finance_level: "track" } },
      { id: "org-collect", modules: { finance_level: "collect" } },
      { id: "org-off", modules: { finance_level: "track", bank_feed: false } },
    ],
    hoa_connections: [connection("c-plaid", ORG, "plaid")],
    bank_accounts: [],
    bank_transactions: [],
  };
  vi.stubGlobal("fetch", () => {
    throw new Error("the network must not be used in tests");
  });
  restore = registerAdapter({
    provider: "plaid",
    credentialFields: [],
    addable: false,
    create: (_c, { credentials, signal }) => plaidAdapter(credentials.accessToken ?? "", { config: CONFIG, fetch: fakeFetch, signal }),
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  restore();
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

const CLEAN = ["txn-fixture-001", "txn-fixture-002", "txn-fixture-004", "txn-fixture-005", "txn-fixture-006"];

describe("one connection, the three fixture pages", () => {
  it("creates the accounts, writes every page, removes, posts the pending row, and saves the cursor last", async () => {
    const r = await sync();
    expect(r).toMatchObject({ pages: 3, accountsCreated: 2, restarted: false, more: false });
    expect(syncCalls).toEqual([undefined, "cursor-fixture-1", "cursor-fixture-2"]);

    expect(db.bank_accounts!.map((a) => [a.external_id, a.connection, a.organization, a.balance_current, a.balance_at])).toEqual([
      ["acct-fixture-chk", "c-plaid", ORG, 110, NOW.toISOString()],
      ["acct-fixture-sav", "c-plaid", ORG, 210.55, NOW.toISOString()],
    ]);
    // A new account holds no fund yet, so it reads as Operating: owners see its balance (Decided 2).
    expect(db.bank_accounts!.map((a) => a.owner_visible)).toEqual([true, true]);
    expect(externals()).toEqual(CLEAN);
    expect(byExt("txn-fixture-001")).toMatchObject({ amount: -455.5, name: "GREEN LAWN LANDSCAPING" });
    expect(byExt("txn-fixture-002")).toMatchObject({ removed_at: NOW.toISOString() });
    // The pending row became the posted one in place.
    expect(byExt("txn-fixture-006")).toMatchObject({ pending: false, pending_external_id: "txn-fixture-003", date: "2026-12-04", removed_at: null });
    expect(txs().every((t) => t.organization === ORG)).toBe(true);

    const c = db.hoa_connections![0]!;
    expect(c).toMatchObject({ sync_cursor: "cursor-fixture-3", last_synced_at: NOW.toISOString() });
    // The cursor is the last write of the run.
    const writes = log.filter((l) => !l.startsWith("read:"));
    expect(writes.at(-1)).toBe("update:hoa_connections");
    expect(writes.filter((l) => l === "update:hoa_connections")).toHaveLength(2); // withConnection's last_ok_at, then the cursor
    expect(writes.indexOf("update:hoa_connections")).toBeLessThan(writes.indexOf("create:bank_accounts"));
  });

  it("a second run from the saved cursor writes nothing new", async () => {
    await sync();
    const before = JSON.stringify(txs());
    answer = (cursor) => {
      expect(cursor).toBe("cursor-fixture-3");
      return { body: { ...fixture("transactions-sync-3"), added: [], removed: [], next_cursor: "cursor-fixture-3" } };
    };
    log = [];
    const r = await sync();
    expect(r).toMatchObject({ created: 0, updated: 0, removed: 0, accountsCreated: 0 });
    expect(JSON.stringify(txs())).toBe(before);
    expect(log.filter((l) => l.includes("bank_transactions") && !l.startsWith("read:"))).toEqual([]);
  });
});

describe("a crash before the cursor is saved", () => {
  for (const [label, nth, what] of [
    ["update:hoa_connections", 2, "at the cursor write"],
    ["batch:bank_transactions", 2, "after two pages were written"],
    ["create:bank_transactions", 2, "between pages"],
  ] as const) {
    it(`${what}: the cursor stays, and the rerun writes no duplicate`, async () => {
      crashOn = { label, nth };
      await expect(sync()).rejects.toThrow("crash");
      expect(db.hoa_connections![0]!.sync_cursor).toBeNull();

      syncCalls = [];
      await sync();
      expect(syncCalls[0]).toBeUndefined(); // read again from the start
      expect(externals()).toEqual(CLEAN);
      expect(db.bank_accounts).toHaveLength(2);
      expect(byExt("txn-fixture-002")!.removed_at).toBe(NOW.toISOString());
      expect(byExt("txn-fixture-001")!.amount).toBe(-455.5);
      expect(db.hoa_connections![0]!.sync_cursor).toBe("cursor-fixture-3");
    });
  }

  it("a provider failure mid-pagination writes no page and keeps the cursor", async () => {
    answer = (cursor) => (cursor === "cursor-fixture-1" ? { status: 500, body: {} } : fixturePages(cursor));
    await expect(sync()).rejects.toMatchObject({ statusCode: 502, data: { reason: "provider_down" } });
    expect(txs()).toEqual([]);
    expect(db.bank_accounts).toEqual([]);
    expect(db.hoa_connections![0]!.sync_cursor).toBeNull();
  });
});

describe("mutation during pagination", () => {
  it("restarts once from the last saved cursor", async () => {
    db.hoa_connections![0]!.sync_cursor = "cursor-fixture-1";
    let failed = false;
    answer = (cursor) => {
      if (cursor === "cursor-fixture-2" && !failed) {
        failed = true;
        return { status: 400, body: fixture("error-mutation-during-pagination") };
      }
      return fixturePages(cursor);
    };
    const r = await sync();
    expect(r).toMatchObject({ restarted: true, pages: 2 });
    expect(syncCalls).toEqual(["cursor-fixture-1", "cursor-fixture-2", "cursor-fixture-1", "cursor-fixture-2"]);
    // Page 2's `modified` names a row this store never had: it is created.
    expect(externals()).toEqual(["txn-fixture-001", "txn-fixture-004", "txn-fixture-005", "txn-fixture-006"]);
    expect(db.hoa_connections![0]!.sync_cursor).toBe("cursor-fixture-3");
  });

  it("a second mutation fails the run and writes nothing", async () => {
    answer = (cursor) => (cursor === "cursor-fixture-1" ? { status: 400, body: fixture("error-mutation-during-pagination") } : fixturePages(cursor));
    await expect(sync()).rejects.toMatchObject({ statusCode: 502, data: { reason: "provider_down" } });
    expect(syncCalls).toEqual([undefined, "cursor-fixture-1", undefined, "cursor-fixture-1"]);
    expect(txs()).toEqual([]);
    expect(db.hoa_connections![0]!.sync_cursor).toBeNull();
  });
});

describe("removed rows", () => {
  it("are marked, never deleted; a deposit or expense match is dropped, a transfer is kept", async () => {
    db.hoa_connections![0]!.sync_cursor = "cursor-old";
    db.bank_accounts = [{ id: "acct-chk", organization: ORG, connection: "c-plaid", external_id: "acct-fixture-chk", status: "active" }];
    const row = (id: string, ext: string, extra: Row) => ({ id, organization: ORG, account: "acct-chk", external_id: ext, date: "2026-11-01", amount: -10, pending: false, removed_at: null, ...extra });
    db.bank_transactions = [
      row("t-dep", "x-dep", { match_kind: "deposit", deposit: "dep-1", matched_by: "u1", matched_at: "2026-11-02T00:00:00.000Z" }),
      row("t-exp", "x-exp", { match_kind: "expense", expense: "exp-1", matched_by: "u1", matched_at: "2026-11-02T00:00:00.000Z" }),
      row("t-xfer", "x-xfer", { match_kind: "transfer", transfer: "ft-1", pair: "t-other" }),
      row("t-keep", "x-keep", { match_kind: "deposit", deposit: "dep-2" }),
    ];
    answer = () => ({
      body: { added: [], modified: [], removed: ["x-dep", "x-exp", "x-xfer", "x-unknown"].map((transaction_id) => ({ transaction_id })), accounts: [], next_cursor: "cursor-new", has_more: false },
    });
    const r = await sync();
    expect(r.removed).toBe(3);
    const t = (id: string) => db.bank_transactions!.find((x) => x.id === id)!;
    expect(db.bank_transactions).toHaveLength(4);
    expect(t("t-dep")).toMatchObject({ removed_at: NOW.toISOString(), match_kind: "none", deposit: null, matched_by: null, matched_at: null });
    expect(t("t-exp")).toMatchObject({ removed_at: NOW.toISOString(), match_kind: "none", expense: null });
    expect(t("t-xfer")).toMatchObject({ removed_at: NOW.toISOString(), match_kind: "transfer", transfer: "ft-1", pair: "t-other" });
    expect(t("t-keep")).toMatchObject({ removed_at: null, match_kind: "deposit", deposit: "dep-2" });
    expect(db.hoa_connections![0]!.sync_cursor).toBe("cursor-new");
  });

  it("an uploaded statement row survives a page that removes and modifies other rows (spec-past-books §3)", async () => {
    db.hoa_connections![0]!.sync_cursor = "cursor-old";
    db.bank_accounts = [{ id: "acct-chk", organization: ORG, connection: "c-plaid", external_id: "acct-fixture-chk", status: "active" }];
    const row = (id: string, ext: string, extra: Row) => ({ id, organization: ORG, account: "acct-chk", external_id: ext, date: "2025-11-01", amount: -10, pending: false, removed_at: null, match_kind: "none", ...extra });
    const upload = row("t-up", "upload:imp-1:3", { source: "upload", statement_import: "imp-1", name: "ZELLE FROM SMITH J" });
    db.bank_transactions = [row("t-gone", "x-gone", { source: "plaid" }), row("t-mod", "x-mod", { source: "plaid" }), { ...upload }];
    answer = () => ({
      body: {
        added: [],
        modified: [{ transaction_id: "x-mod", account_id: "acct-fixture-chk", date: "2025-11-02", amount: 12, name: "CHANGED", pending: false }],
        removed: ["x-gone"].map((transaction_id) => ({ transaction_id })),
        accounts: [],
        next_cursor: "cursor-new",
        has_more: false,
      },
    });
    await sync();
    const t = (id: string) => db.bank_transactions!.find((x) => x.id === id)!;
    expect(t("t-gone").removed_at).toBe(NOW.toISOString());
    expect(t("t-mod")).toMatchObject({ name: "CHANGED", amount: -12 });
    expect(t("t-up")).toEqual(upload);
  });

  it("a posted row keeps the pending row's match", async () => {
    db.bank_accounts = [{ id: "acct-chk", organization: ORG, connection: "c-plaid", external_id: "acct-fixture-chk", status: "active" }];
    db.hoa_connections![0]!.sync_cursor = "cursor-fixture-2";
    db.bank_transactions = [
      { id: "t-pend", organization: ORG, account: "acct-chk", external_id: "txn-fixture-003", date: "2026-12-03", amount: -89.1, pending: true, removed_at: null, match_kind: "expense", expense: "exp-9" },
    ];
    await sync();
    expect(db.bank_transactions!.find((x) => x.id === "t-pend")).toMatchObject({ external_id: "txn-fixture-006", pending: false, match_kind: "expense", expense: "exp-9", removed_at: null });
    // The savings account the page named is created, the checking one's balance updated.
    expect(db.bank_accounts!.map((a) => [a.external_id, a.balance_current])).toEqual([["acct-fixture-chk", 110], ["acct-fixture-sav", 210.55]]);
  });
});

describe("failures", () => {
  it("an auth failure sets the connection failing and writes nothing else", async () => {
    answer = () => ({ status: 400, body: fixture("error-item-login-required") });
    await expect(sync()).rejects.toMatchObject({ statusCode: 502, data: { reason: "provider_auth" } });
    expect(db.hoa_connections![0]).toMatchObject({ status: "failing", sync_cursor: null, last_synced_at: null });
    expect(String(db.hoa_connections![0]!.last_error)).not.toMatch(/ITEM_LOGIN|error_message/);
    expect(txs()).toEqual([]);
  });

  it("a transaction on an account no page described asks for the account list", async () => {
    answer = () => ({ body: { ...fixture("transactions-sync-2"), modified: [], next_cursor: "c-x", has_more: false } });
    const r = await sync();
    expect(r.accountsCreated).toBe(2);
    expect(externals()).toEqual(["txn-fixture-004", "txn-fixture-005"]);
  });
});

describe("the demo adapter", () => {
  it("syncs with no network, and a rerun from the start writes no duplicate", async () => {
    db.hoa_connections = [connection("c-demo", ORG, "demo")];
    const first = await sync("c-demo");
    expect(first.pages).toBeGreaterThan(1);
    const rows = externals();
    // Stored under the community: the sample bank's ids are the same for every community, and external_id is unique.
    expect(rows).toContain(`${ORG}:demo-txn-posted`);
    expect(rows).not.toContain(`${ORG}:demo-txn-pending`);
    expect(rows.every((id: string) => id.startsWith(`${ORG}:`))).toBe(true);
    expect(new Set(rows).size).toBe(rows.length);

    // Again from the saved cursor (the last page again), then from scratch.
    expect(await sync("c-demo")).toMatchObject({ created: 0, removed: 0 });
    db.hoa_connections![0]!.sync_cursor = null;
    expect(await sync("c-demo")).toMatchObject({ created: 0, accountsCreated: 0 });
    expect(externals()).toEqual(rows);
  });

  it("two communities connect the sample bank on one instance: both sync (external ids are unique across the instance)", async () => {
    const TWO = "22222222-2222-4222-8222-222222222222";
    db.hoa_connections = [connection("c-demo", ORG, "demo"), connection("c-demo-2", TWO, "demo")];
    const a = await sync("c-demo");
    const b = await sync("c-demo-2");
    expect(b).toMatchObject({ created: a.created, accountsCreated: 2 });
    expect(db.bank_accounts!.filter((x) => x.organization === TWO)).toHaveLength(2);
    expect(txs().filter((t) => t.organization === TWO)).toHaveLength(a.created);
  });
});

describe("the cron", () => {
  beforeEach(() => {
    db.hoa_connections = [
      connection("c-plaid", ORG, "plaid"),
      connection("c-recent", ORG, "demo", { last_synced_at: new Date(NOW.getTime() - 60 * 60_000).toISOString() }),
      connection("c-stale", ORG, "demo", { last_synced_at: new Date(NOW.getTime() - 7 * 60 * 60_000).toISOString() }),
      connection("c-collect", "org-collect", "demo"),
      connection("c-off", "org-off", "demo"),
      connection("c-paused", ORG, "demo", { status: "paused" }),
      connection("c-door", ORG, "demo", { category: "access_control" }),
    ];
  });

  it("syncs active bank connections of Track orgs not synced in six hours; one failing does not stop the rest", async () => {
    answer = () => ({ status: 400, body: fixture("error-item-login-required") });
    const r = await syncAll({ now, keys: KEYS });
    expect(r).toMatchObject({ dry: false, schemaMissing: false, eligible: 2, skipped: 3, synced: 1, failed: 1 });
    expect(r.results).toEqual([
      { connectionId: "c-plaid", error: "provider_auth" },
      expect.objectContaining({ connectionId: "c-stale" }),
    ]);
    const ids = new Set(db.hoa_connections!.filter((c) => c.last_synced_at === NOW.toISOString()).map((c) => c.id));
    expect(ids).toEqual(new Set(["c-stale"]));
  });

  it("a dry run counts and calls nothing", async () => {
    const r = await syncAll({ now, keys: KEYS, dry: true });
    expect(r).toMatchObject({ dry: true, eligible: 2, skipped: 3, synced: 0 });
    expect(syncCalls).toEqual([]);
    expect(log.filter((l) => !l.startsWith("read:"))).toEqual([]);
  });

  it("before the bank schema is applied, it logs and writes nothing", async () => {
    schemaMissing = true;
    await expect(syncAll({ now, keys: KEYS })).resolves.toMatchObject({ schemaMissing: true, eligible: 0, synced: 0 });
    expect(log.filter((l) => !l.startsWith("read:"))).toEqual([]);
  });

  it("dueForSync: level, toggle and age", () => {
    const org = (modules: unknown) => ({ id: "o", modules });
    expect(dueForSync({ organization: org({ finance_level: "track" }) }, NOW)).toBe(true);
    expect(dueForSync({ organization: org({ finance_level: "collect" }) }, NOW)).toBe(false);
    expect(dueForSync({ organization: org({ finance_level: "track", bank_feed: false }) }, NOW)).toBe(false);
    expect(dueForSync({ organization: "o" }, NOW)).toBe(false);
    expect(dueForSync({ organization: org({ finance_level: "track" }), last_synced_at: new Date(NOW.getTime() - 6 * 3_600_000).toISOString() }, NOW)).toBe(true);
    expect(dueForSync({ organization: org({ finance_level: "track" }), last_synced_at: new Date(NOW.getTime() - 6 * 3_600_000 + 1).toISOString() }, NOW)).toBe(false);
  });
});

describe("GET /api/bank/sync", () => {
  const SECRET = "cron-secret-fixture";
  let handler: (event: any) => Promise<any>;
  const event = (headers: Record<string, string> = {}, query: Record<string, string> = {}) => ({ headers, query });

  beforeEach(async () => {
    process.env.CRON_SECRET = SECRET;
    vi.stubGlobal("defineEventHandler", (h: unknown) => h);
    vi.stubGlobal("getQuery", (e: any) => e.query);
    vi.stubGlobal("getHeader", (e: any, name: string) => e.headers[name]);
    vi.stubGlobal("getUserSession", async () => ({}));
    vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleAppAdmin: "role-app-admin" } }));
    handler = (await import("#core/server/api/bank/sync")).default as any;
    (await import("#core/server/utils/job-heartbeat"))._resetJobHeartbeat();
  });
  afterEach(() => {
    delete process.env.CRON_SECRET;
  });

  it("refuses a caller without the cron secret or an app admin session", async () => {
    await expect(handler(event())).rejects.toMatchObject({ statusCode: 401 });
    await expect(handler(event({ authorization: "Bearer wrong" }))).rejects.toMatchObject({ statusCode: 401 });
  });

  it("answers 200 and does nothing before the bank schema is applied", async () => {
    schemaMissing = true;
    await expect(handler(event({ authorization: `Bearer ${SECRET}` }))).resolves.toMatchObject({ schemaMissing: true, synced: 0 });
    expect(db.ops_job_heartbeats).toEqual([expect.objectContaining({ id: "bank-sync", last_status: "ok", last_via: "cron", last_summary: expect.objectContaining({ schemaMissing: true }) })]);
  });

  it("?dry=1 counts only", async () => {
    await expect(handler(event({ authorization: `Bearer ${SECRET}` }, { dry: "1" }))).resolves.toMatchObject({ dry: true, eligible: 1 });
    // Nothing written, not even a heartbeat.
    expect(log.filter((l) => !l.startsWith("read:"))).toEqual([]);
  });

  it("is scheduled daily at 11:15 UTC, and the ops health page knows the job", async () => {
    const crons = (await import("../../vercel.json")).default.crons as Array<{ path: string; schedule: string }>;
    const { OPS_JOBS } = await import("#core/shared/ops/jobs");
    const job = OPS_JOBS.find((j) => j.key === "bank-sync");
    expect(job).toMatchObject({ runner: "vercel", everyMinutes: 1440, source: "/api/bank/sync", schedule: "15 11 * * *" });
    expect(crons).toContainEqual({ path: "/api/bank/sync", schedule: job!.schedule });
  });
});

// ---- 2.2: the lock, the attempt floor, the weekly balance rule ---------------
// (docs/spec-bank-feed-stripe.md §6; plan Q4)

const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const run = (id = "c-plaid", manual = false) => runSync(conn(id), { now, keys: KEYS, manual });
const row = (id = "c-plaid") => db.hoa_connections!.find((c) => c.id === id)!;

describe("the sync lock (syncing_since)", () => {
  it("a held lock skips: no provider call, no write", async () => {
    row().syncing_since = ago(3 * MIN);
    log = [];
    await expect(run()).resolves.toMatchObject({ ran: false, reason: "locked", retryAfterSeconds: 7 * 60 });
    expect(syncCalls).toEqual([]);
    expect(log.filter((l) => !l.startsWith("read:"))).toEqual([]);
    expect(row()).toMatchObject({ syncing_since: ago(3 * MIN), last_synced_at: null });
  });

  it("a stale lock (a crashed run) is taken, and released with the cursor", async () => {
    row().syncing_since = ago(SYNC_LOCK_STALE_MS + MIN);
    const r = await run();
    expect(r).toMatchObject({ ran: true, result: { pages: 3, accountsCreated: 2 } });
    expect(row()).toMatchObject({ syncing_since: null, last_attempt_at: NOW.toISOString(), last_synced_at: NOW.toISOString(), sync_cursor: "cursor-fixture-3" });
    const writes = log.filter((l) => !l.startsWith("read:"));
    // Lock first, released in the cursor write: no extra write.
    expect(writes[0]).toBe("update:hoa_connections");
    expect(writes.at(-1)).toBe("update:hoa_connections");
    expect(writes.filter((l) => l === "update:hoa_connections")).toHaveLength(3); // lock, withConnection's last_ok_at, cursor + release
  });

  it("a failed run releases the lock and keeps the cursor", async () => {
    answer = () => ({ status: 500, body: {} });
    await expect(run()).rejects.toMatchObject({ statusCode: 502, data: { reason: "provider_down" } });
    expect(row()).toMatchObject({ syncing_since: null, last_attempt_at: NOW.toISOString(), sync_cursor: null, last_synced_at: null });
  });

  it("the cron skips a connection another run holds and takes a stale one", async () => {
    db.hoa_connections = [
      connection("c-held", ORG, "demo", { syncing_since: ago(MIN) }),
      connection("c-crashed", ORG, "demo", { syncing_since: ago(SYNC_LOCK_STALE_MS) }),
    ];
    const r = await syncAll({ now, keys: KEYS });
    expect(r).toMatchObject({ eligible: 1, skipped: 1, synced: 1, failed: 0 });
    expect(r.results).toEqual([expect.objectContaining({ connectionId: "c-crashed" })]);
    expect(row("c-held")).toMatchObject({ syncing_since: ago(MIN), last_synced_at: null });
    expect(row("c-crashed")).toMatchObject({ syncing_since: null, last_synced_at: NOW.toISOString() });
  });

  it("syncLockHeld: none, fresh, stale", () => {
    expect(syncLockHeld({ syncing_since: null }, NOW)).toBe(false);
    expect(syncLockHeld({ syncing_since: ago(SYNC_LOCK_STALE_MS - 1) }, NOW)).toBe(true);
    expect(syncLockHeld({ syncing_since: ago(SYNC_LOCK_STALE_MS) }, NOW)).toBe(false);
  });
});

describe("the Sync now floor (last_attempt_at)", () => {
  it("a failed sync holds the floor: the next Sync now within ten minutes is refused and calls nothing", async () => {
    answer = () => ({ status: 500, body: {} });
    await expect(run("c-plaid", true)).rejects.toMatchObject({ statusCode: 502 });
    expect(row().last_synced_at).toBeNull();
    syncCalls = [];
    answer = fixturePages;
    await expect(run("c-plaid", true)).resolves.toEqual({ ran: false, reason: "too_soon", retryAfterSeconds: 600 });
    expect(syncCalls).toEqual([]);
  });

  it("past the floor Sync now runs; the cron does not use the floor", async () => {
    row().last_attempt_at = ago(SYNC_NOW_MIN_MS);
    await expect(run("c-plaid", true)).resolves.toMatchObject({ ran: true });
    row().last_attempt_at = ago(MIN);
    row().last_synced_at = null;
    row().sync_cursor = null; // read the fixture pages again
    await expect(run("c-plaid", false)).resolves.toMatchObject({ ran: true });
  });

  it("syncNowWaitMs: from the latest of the last attempt and the last sync; none waits nothing", () => {
    expect(syncNowWaitMs({}, NOW)).toBe(0);
    expect(syncNowWaitMs({ last_attempt_at: ago(4 * MIN), last_synced_at: ago(DAY) }, NOW)).toBe(6 * MIN);
    expect(syncNowWaitMs({ last_attempt_at: null, last_synced_at: ago(9 * MIN) }, NOW)).toBe(MIN);
    expect(syncNowWaitMs({ last_attempt_at: ago(11 * MIN) }, NOW)).toBe(0);
  });
});

describe("balances: weekly and on Sync now, for a provider with refresh (plan Q4)", () => {
  let fc: string[] = [];
  let account: any;
  let undo: () => void = () => {};
  const A = "fca_fixture_1";

  beforeEach(() => {
    fc = [];
    account = { account_id: A, name: "Checking", mask: "6789", subtype: "checking", balances: { current: null, available: null }, balance_as_of: null };
    db.hoa_connections = [connection("c-fc", ORG, "demo", { provider: "stripe_fc" })];
    undo = registerAdapter({
      provider: "stripe_fc",
      credentialFields: [],
      addable: false,
      create: () =>
        ({
          provider: "stripe_fc",
          category: "bank_feed",
          test: async () => ({ ok: true }),
          listAccounts: async () => [account],
          removeItem: async () => {},
          syncTransactions: async (cursor: string | null) => {
            fc.push(`sync:${cursor}`);
            return { added: [], modified: [], removed: [], accounts: [account], nextCursor: "fc-cursor", hasMore: false };
          },
          refresh: async (f: string) => {
            fc.push(`refresh:${f}`);
            return { asked: [A] };
          },
        }) as any,
    });
  });
  afterEach(() => undo());

  const stored = (balance_at: string | null) =>
    db.bank_accounts!.push({ id: "a-fc", organization: ORG, external_id: A, connection: "c-fc", status: "active", balance_current: 50, balance_available: 50, balance_at });

  it("over a week old: the sync asks for balances once, after the cursor is saved", async () => {
    stored(ago(BALANCE_REFRESH_AGE_MS + MIN));
    const r = await run("c-fc");
    expect(r).toMatchObject({ ran: true, result: { balanceAsked: true } });
    expect(fc).toEqual(["sync:null", "refresh:balance"]);
    // No read time from the provider: the stored balance and its date stay.
    expect(db.bank_accounts![0]).toMatchObject({ balance_current: 50, balance_at: ago(BALANCE_REFRESH_AGE_MS + MIN) });
    expect(row("c-fc")).toMatchObject({ sync_cursor: "fc-cursor", syncing_since: null });
  });

  it("under a week old: nothing asked (a daily sync costs no balance call)", async () => {
    stored(ago(6 * DAY));
    const r = await run("c-fc");
    expect(r).toMatchObject({ ran: true, result: { balanceAsked: false } });
    expect(fc).toEqual(["sync:null"]);
  });

  it("balance_at is the provider's read time, never the sync's; a fresh read stops the weekly ask", async () => {
    stored(ago(30 * DAY));
    account.balances = { current: 870, available: 880 };
    account.balance_as_of = ago(DAY);
    const r = await run("c-fc");
    expect(r).toMatchObject({ ran: true, result: { balanceAsked: false } });
    expect(db.bank_accounts![0]).toMatchObject({ balance_current: 870, balance_available: 880, balance_at: ago(DAY) });
    expect(fc).toEqual(["sync:null"]);
  });

  it("a new account with no balance yet is stored without a date, and balances are asked", async () => {
    const r = await run("c-fc");
    expect(db.bank_accounts).toEqual([expect.objectContaining({ external_id: A, balance_at: null })]);
    expect(r).toMatchObject({ ran: true, result: { accountsCreated: 1, balanceAsked: true } });
    expect(fc).toEqual(["sync:null", "refresh:balance"]);
  });

  it("Sync now asks for transactions and balances first, then syncs, and asks nothing after", async () => {
    stored(ago(BALANCE_REFRESH_AGE_MS + MIN));
    const r = await run("c-fc", true);
    expect(r).toMatchObject({ ran: true, result: { balanceAsked: true } });
    expect(fc).toEqual(["refresh:transactions", "refresh:balance", "sync:null"]);
  });

  it("a failed balance ask leaves the sync standing and says only our reason", async () => {
    stored(null);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const adapterEntry = (await import("#core/server/connections/index")).adapterEntryOf("stripe_fc")!;
    const undoFail = registerAdapter({
      ...adapterEntry,
      create: (...a: any[]) => ({ ...(adapterEntry.create as any)(...a), refresh: async () => { throw Object.assign(new Error("Stripe said: secret text"), { status: 500 }); } }) as any,
    });
    try {
      const r = await run("c-fc");
      expect(r).toMatchObject({ ran: true, result: { balanceAsked: false } });
      expect(row("c-fc")).toMatchObject({ sync_cursor: "fc-cursor", last_synced_at: NOW.toISOString(), syncing_since: null });
      expect(warn.mock.calls.flat().join(" ")).not.toMatch(/Stripe said|secret/);
    } finally {
      undoFail();
    }
  });

  it("Plaid (no refresh) is untouched: no ask, balance_at is the sync's time", async () => {
    db.hoa_connections = [connection("c-plaid", ORG, "plaid")];
    const r = await run("c-plaid", true);
    expect(r.ran && "balanceAsked" in r.result).toBe(false);
    expect(db.bank_accounts!.every((a) => a.balance_at === NOW.toISOString())).toBe(true);
  });

  it("balancesStale: none, newest under and over a week", () => {
    expect(balancesStale([null], NOW)).toBe(true);
    expect(balancesStale([ago(30 * DAY), ago(DAY)], NOW)).toBe(false);
    expect(balancesStale([ago(BALANCE_REFRESH_AGE_MS + 1)], NOW)).toBe(true);
  });
});
