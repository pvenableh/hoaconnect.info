/**
 * The bank routes (docs/spec-bank-accounts.md §3, §4, Decided): who may do
 * what, the Track module gate, a clear 409 before the schema is applied,
 * connect (exchange, sealed secret, duplicate Items, replayed keys, the demo
 * sample bank, the first sync, the ledger entry), disconnect (`/item/remove`
 * first, a failed removal keeps the row), sync now (429), account mapping, the
 * feed and its notes and expense links. No secret in any answer.
 *
 * Against an in-memory Directus. Plaid is a stubbed `fetch` serving the
 * fixtures: any other path, or a call the test did not expect, fails.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readSpec, ev, sdkMock } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

// Stripe: a fake client (below), and the community's mode as `stripeModeFor` answers it.
const fc = vi.hoisted(() => ({
  calls: [] as string[],
  accounts: {} as Record<string, any>,
  sessions: {} as Record<string, any>,
  fail: new Set<string>(),
  mode: "test" as "test" | "live",
}));
vi.mock("#core/server/utils/stripe", () => {
  const run = <T>(name: string, value: () => T) => {
    fc.calls.push(name);
    if (fc.fail.has(name.split(" ")[0]!)) throw Object.assign(new Error("secret-ish text must not leak"), { statusCode: 500 });
    return value();
  };
  const account = (id: string) => {
    if (!fc.accounts[id]) throw Object.assign(new Error("secret-ish text"), { statusCode: 404, code: "resource_missing" });
    return fc.accounts[id];
  };
  const client = (mode: string) => ({
    customers: { create: async () => run("customer", () => ({ id: "cus_TestHolder0001" })) },
    financialConnections: {
      sessions: {
        create: async (p: any) => run(`session ${mode} ${p.account_holder.customer}`, () => ({ id: "fcsess_new", client_secret: "fcsess_client_secret_FAKE" })),
        retrieve: async (id: string) => run("sessionRead", () => fc.sessions[id]),
      },
      accounts: {
        retrieve: async (id: string) => run(`retrieve ${id}`, () => account(id)),
        subscribe: async (id: string) => run(`subscribe ${id}`, () => account(id)),
        refresh: async (id: string) => run(`refresh ${id}`, () => account(id)),
        disconnect: async (id: string) => run(`disconnect ${id}`, () => Object.assign(account(id), { status: "disconnected" })),
      },
      transactions: {
        list: async (p: any) => run(`list ${p.account}`, () => ({ data: fc.accounts[p.account].rows, has_more: false })),
      },
    },
  });
  // readFundRows asks the platform mode (B.2 I3: settled, this-mode money only).
  return { getStripeForMode: client, stripeModeFor: async () => fc.mode, isStripeLiveMode: () => fc.mode === "live" };
});

const fixture = (name: string): any => JSON.parse(readFileSync(resolve(__dirname, "../fixtures/plaid", `${name}.json`), "utf8"));

const ORG = "org-1";
const DEMO = "org-demo";
const OTHER = "org-2";
const KEY = randomBytes(32).toString("base64");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const OP = U(1), RES = U(2), OLD = U(4), THEIRS = U(5);

const WHO = {
  admin: { userId: "uA", role: "role-admin", term: false },
  board: { userId: "uB", role: null, term: true },
  billing: { userId: "uM", role: "role-pm", term: false, grants: { billing: true } },
  manager: { userId: "uN", role: "role-pm", term: false, grants: { projects: true } },
  owner: { userId: "uO", role: null, term: false },
  pending: { userId: "uP", role: null, term: false, status: "pending" },
  outsider: { userId: "uX", role: null, term: false, none: true },
} as Record<string, any>;

const state: any = { who: "admin", db: {}, ledger: [], requests: [], schemaMissing: false, failLedger: false, writes: [] };
let counter = 100;
let runtime: Record<string, unknown>;

type Row = Record<string, any>;
const DEMO_SECRET = { value: "" };

function seed(): Record<string, Row[]> {
  const members = (org: string) =>
    Object.entries(WHO)
      .filter(([, w]) => !w.none)
      .map(([k, w]) => ({
        id: `m-${org}-${k}`, user: w.userId, organization: org, status: w.status ?? "active", role: w.role, first_name: k, last_name: "Person",
        email: null, manager_permissions: w.grants ?? null,
        board_member_terms: w.term ? [{ title: "director", status: "published", term_start: null, term_end: null }] : [],
      }));
  const fund = (id: string, extra: Row) => ({
    id, organization: ORG, status: "active", opening_balance: "0.00", opening_balance_date: null, owner_visible: true, purpose: null,
    target_amount: null, project: null, sort: null, date_created: "2026-01-01T00:00:00.000Z", ...extra,
  });
  const account = (id: string, extra: Row) => ({
    id, organization: ORG, connection: "c-demo", external_id: `ext-${id}`, name: id, mask: "0000", subtype: "checking", fund: null, owner_visible: true,
    receives_payments: false, status: "active", balance_current: "1000.00", balance_available: "900.00", balance_at: "2026-12-05T10:00:00.000Z", sort: null, ...extra,
  });
  const tx = (id: string, extra: Row) => ({
    id, organization: ORG, account: "a-chk", external_id: `t-${id}`, date: "2026-12-01", amount: "-100.00", name: id, merchant: null, category_hint: null,
    pending: false, removed_at: null, match_kind: "none", deposit: null, transfer: null, expense: null, pair: null, matched_by: null, matched_at: null, note: null, ...extra,
  });
  return {
    hoa_members: [...members(ORG), ...members(DEMO).map((m) => ({ ...m, organization: DEMO }))],
    hoa_organizations: [
      { id: ORG, name: "Oak HOA", slug: "oak", is_demo: false, active_addons: {}, modules: { finance_level: "track" } },
      { id: DEMO, name: "Demo HOA", slug: "demo", is_demo: true, active_addons: {}, modules: { finance_level: "track" } },
      { id: OTHER, name: "Elm HOA", slug: "elm", is_demo: false, active_addons: {}, modules: { finance_level: "track" } },
    ],
    finance_funds: [
      fund(OP, { name: "Operating", kind: "operating", sort: 0 }),
      fund(RES, { name: "Reserve", kind: "reserve", sort: 1 }),
      fund(OLD, { name: "Old", kind: "other", status: "closed", sort: 2 }),
      { ...fund(THEIRS, { name: "Operating", kind: "operating" }), organization: OTHER },
    ],
    payment_allocations: [{ id: "al1", organization: ORG, fund: OP, member: null, payment_request: null, kind: "payment", amount: "800.00", date: "2026-03-05" }],
    payment_expenses: [
      { id: "e-100", organization: ORG, fund: null, status: "paid", title: "Mowing", vendor: "Lawn Co", amount: "100.00", paid_date: "2026-12-01" },
      { id: "e-100b", organization: ORG, fund: null, status: "paid", title: "Mowing 2", vendor: "Lawn Co", amount: "100.00", paid_date: "2026-12-02" },
      { id: "e-open", organization: ORG, fund: null, status: "approved", title: "Not paid", vendor: null, amount: "100.00", paid_date: null },
      { id: "e-other", organization: OTHER, fund: null, status: "paid", title: "Theirs", vendor: null, amount: "100.00", paid_date: "2026-12-01" },
      { id: "e-50", organization: ORG, fund: null, status: "paid", title: "Other amount", vendor: null, amount: "50.00", paid_date: "2026-12-01" },
    ],
    fund_transfers: [],
    hoa_connections: [
      {
        id: "c-demo", organization: ORG, category: "bank_feed", provider: "demo", label: "Sample bank", status: "active", secret: DEMO_SECRET.value, settings: { clientKey: "key-existing-1" },
        institution: null, external_id: null, sync_cursor: null, last_synced_at: null, last_ok_at: null, last_error: null, date_created: "2026-12-01T00:00:00.000Z",
      },
    ],
    bank_accounts: [
      account("a-chk", { name: "Operating checking", mask: "1234", receives_payments: true }),
      account("a-sav", { name: "Reserve savings", mask: "5678", subtype: "savings", fund: RES, owner_visible: false, balance_current: "5000.00" }),
      account("a-hid", { name: "Card", mask: "9999", status: "hidden" }),
      account("a-old", { name: "Closed account", mask: "4444", status: "disconnected", connection: null }),
      { ...account("a-theirs", { name: "Their account" }), organization: OTHER },
    ],
    bank_transactions: [
      tx("t1", { date: "2026-12-05", amount: "-100.00" }),
      tx("t2", { date: "2026-12-04", amount: "250.00", name: "Deposit" }),
      tx("t3", { date: "2026-12-03", amount: "-30.00", pending: true }),
      tx("t4", { date: "2026-12-02", amount: "-20.00", account: "a-sav" }),
      tx("t5", { date: "2026-12-01", amount: "-10.00", account: "a-hid" }),
      tx("t6", { date: "2026-11-30", amount: "-100.00", removed_at: "2026-12-02T00:00:00.000Z" }),
      tx("t7", { date: "2026-11-29", amount: "-5.00", match_kind: "transfer", transfer: "tr1", pair: "t8" }),
      tx("t8", { date: "2026-11-29", amount: "5.00", match_kind: "deposit", deposit: "d1" }),
      { ...tx("t-theirs", {}), organization: OTHER, account: "a-theirs" },
    ],
  };
}

const forbidden = () => Object.assign(new Error("forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });
const NEW_FIELDS = ["institution", "external_id", "sync_cursor", "last_synced_at"];

function request(op: any): any {
  const db = state.db as Record<string, Row[]>;
  const c = op.collection as string | undefined;
  if (state.schemaMissing && c && (c.startsWith("bank_") || (op.cmd === "read" && c === "hoa_connections" && (op.query?.fields ?? []).some((f: string) => NEW_FIELDS.includes(f))))) throw forbidden();
  state.requests.push(`${op.cmd}:${c}`);
  const table = (db[c ?? ""] ??= []);
  switch (op.cmd) {
    case "read": {
      const { offset, limit, ...rest } = op.query ?? {};
      const rows = readSpec(db, { collection: c, ...rest, limit: -1 });
      const from = rows.slice(offset ?? 0);
      return limit > 0 ? from.slice(0, limit) : from;
    }
    case "create":
    case "createMany": {
      const made = (op.cmd === "create" ? [op.data] : op.data).map((d: Row) => {
        const row: Row = { id: `${c}-${++counter}`, date_created: "2026-12-05T11:00:00.000Z", ...(c?.startsWith("bank_transactions") ? { match_kind: "none", removed_at: null } : {}), ...d };
        if (c === "hoa_connections") row.user_created = "app-token-user";
        // Directus's column defaults.
        if (c === "bank_accounts") Object.assign(row, { status: "active", owner_visible: true, receives_payments: false, ...d });
        table.push(row);
        state.writes.push(`create:${c}`);
        if (c === "hoa_connections" && state.failAfterCreate) throw new Error("read back failed");
        return row;
      });
      return op.cmd === "create" ? made[0] : made.map((r: Row) => ({ id: r.id, external_id: r.external_id }));
    }
    case "update": {
      const row = table.find((r) => r.id === op.id);
      if (!row) return null;
      Object.assign(row, op.data);
      state.writes.push(`update:${c}`);
      return { ...row };
    }
    case "updateMany":
      for (const id of op.ids) Object.assign(table.find((r) => r.id === id)!, op.data);
      state.writes.push(`updateMany:${c}`);
      return op.ids.map((id: string) => ({ id }));
    case "updateBatch":
      for (const { id, ...data } of op.items) Object.assign(table.find((r) => r.id === id)!, data);
      state.writes.push(`batch:${c}`);
      return op.items.map((i: Row) => ({ id: i.id }));
    case "delete":
      db[c!] = table.filter((r) => !op.ids.includes(r.id));
      state.writes.push(`delete:${c}`);
      return null;
  }
  throw new Error(`unexpected ${op.cmd}`);
}

// ── Plaid, as a stubbed fetch ───────────────────────────────────────────────

const PAGES: Record<string, string> = { undefined: "transactions-sync-1", "cursor-fixture-1": "transactions-sync-2", "cursor-fixture-2": "transactions-sync-3" };
const NOTHING_NEW = () => ({ ...fixture("transactions-sync-3"), added: [], modified: [], removed: [], next_cursor: "cursor-fixture-3", has_more: false });
const plaid: { calls: Array<{ path: string; body: any }>; fail: Record<string, number>; item: string } = { calls: [], fail: {}, item: "ins_fixture_1" };

const fakeFetch = async (url: string | URL, init?: RequestInit) => {
  const path = new URL(String(url)).pathname;
  const body = JSON.parse(String(init?.body ?? "{}"));
  plaid.calls.push({ path, body });
  state.writes.push(`plaid:${path}`);
  const status = plaid.fail[path];
  let answer: unknown;
  if (status) answer = { error_type: "API_ERROR", error_code: "INTERNAL_SERVER_ERROR", error_message: "secret-ish text must not leak" };
  else if (path === "/link/token/create") answer = fixture("link-token-create");
  else if (path === "/item/public_token/exchange") answer = fixture("public-token-exchange");
  else if (path === "/item/get") answer = { ...fixture("item-get"), item: { item_id: "item-fixture-0001", institution_id: plaid.item } };
  else if (path === "/accounts/get") answer = fixture("accounts-get");
  else if (path === "/item/remove") answer = fixture("item-remove");
  else if (path === "/transactions/sync") answer = PAGES[String(body.cursor)] ? fixture(PAGES[String(body.cursor)]!) : NOTHING_NEW();
  else throw new Error(`unexpected Plaid path ${path}`);
  return new Response(JSON.stringify(answer), { status: status ?? 200, headers: { "content-type": "application/json" } });
};

type Handler = (e: any) => Promise<any>;
const h: Record<string, Handler> = {};

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage ?? o.message ?? "error"), o));
  vi.stubGlobal("getQuery", (e: any) => e.__query);
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("getRouterParam", (e: any, n: string) => e.__params[n]);
  vi.stubGlobal("setResponseHeader", (e: any, n: string, v: string) => ((e.__headers ??= {})[n] = v));
  vi.stubGlobal("requireUserSession", async () => {
    if (state.who === "nobody") throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: { id: WHO[state.who].userId, first_name: state.who, last_name: "Person" } };
  });
  vi.stubGlobal("getTypedDirectus", () => ({ request: async (op: any) => request(op) }));
  const graph = await import("#core/server/utils/directus-graphql");
  vi.stubGlobal("readItemsBatch", graph.readItemsBatchRest);
  vi.stubGlobal("useRuntimeConfig", () => runtime);
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  vi.stubGlobal("ledgerActorFor", async (_o: string, u: any) => ({ userId: u.id, name: `${u.first_name} ${u.last_name}`, email: null }));
  vi.stubGlobal("writeAuditEntry", async (entry: any) => {
    if (state.failLedger) throw new Error("ledger down");
    state.ledger.push(entry);
    return "led-1";
  });
  const secrets = await import("#core/server/utils/connection-secrets");
  DEMO_SECRET.value = secrets.sealCredentials({}, ORG, secrets.connectionKeysFrom(KEY)).sealed;
  const funds = await import("#core/server/utils/funds");
  for (const [k, v] of Object.entries(funds)) vi.stubGlobal(k, v);

  const load = async (p: string) => (await import(/* @vite-ignore */ p)).default as Handler;
  h.linkToken = await load("#core/server/api/org/bank/link-token.post");
  h.connect = await load("#core/server/api/org/bank/connections/index.post");
  h.disconnect = await load("#core/server/api/org/bank/connections/[id].delete");
  h.syncNow = await load("#core/server/api/org/bank/connections/[id]/sync.post");
  h.accounts = await load("#core/server/api/org/bank/accounts/index.get");
  h.patchAccount = await load("#core/server/api/org/bank/accounts/[id].patch");
  h.feed = await load("#core/server/api/org/bank/transactions/index.get");
  h.patchTx = await load("#core/server/api/org/bank/transactions/[id].patch");
});

beforeEach(() => {
  state.who = "admin";
  state.db = seed();
  state.ledger = [];
  state.requests = [];
  state.writes = [];
  state.schemaMissing = false;
  state.failLedger = false;
  state.failAfterCreate = false;
  fc.calls = [];
  fc.accounts = {};
  fc.sessions = {};
  fc.fail.clear();
  fc.mode = "test";
  counter = 100;
  plaid.calls = [];
  plaid.fail = {};
  plaid.item = "ins_fixture_1";
  runtime = { connectionsSecretKey: KEY, public: {}, plaidClientId: "client-fixture", plaidSecret: "secret-fixture-do-not-log", plaidEnv: "sandbox", plaidRedirectUri: "" };
  vi.stubGlobal("fetch", fakeFetch);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const as = (w: string) => (state.who = w);
const table = (name: string): Row[] => state.db[name];
const rowOf = (name: string, id: string) => table(name).find((r) => r.id === id);
const call = (name: string, o: { query?: any; body?: any; params?: any }) => h[name]!(ev(o));
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const reason = (p: Promise<any>) => p.then(() => null, (e) => e.data?.reason ?? null);

const linkToken = (body: any = {}, orgId = ORG) => call("linkToken", { body: { orgId, ...body } });
const connect = (body: any = {}, orgId = ORG) => call("connect", { body: { orgId, clientKey: "key-new-0001", publicToken: "public-sandbox-0001", institutionName: "First Platypus Bank", ...body } });
const disconnect = (id: string, orgId = ORG) => call("disconnect", { query: { orgId }, params: { id } });
const syncNow = (id: string, orgId = ORG) => call("syncNow", { body: { orgId }, params: { id } });
const accounts = (orgId = ORG) => call("accounts", { query: { orgId } });
const patchAccount = (id: string, body: any, orgId = ORG) => call("patchAccount", { body: { orgId, ...body }, params: { id } });
const feed = (query: any = {}, orgId = ORG) => call("feed", { query: { orgId, ...query } });
const patchTx = (id: string, body: any, orgId = ORG) => call("patchTx", { body: { orgId, ...body }, params: { id } });

const MARKERS = ["cs1.", "access-sandbox", "secret-fixture", "key_version", "sync_cursor", "clientKey", "key-new-0001"];
const leaks = (answer: unknown) => MARKERS.filter((m) => JSON.stringify(answer).includes(m));

const everyRoute = () => [
  () => linkToken(),
  () => connect(),
  () => disconnect("c-demo"),
  () => syncNow("c-demo"),
  () => accounts(),
  () => patchAccount("a-chk", { name: "X" }),
  () => feed(),
  () => patchTx("t1", { note: "x" }),
];

// ── §3: who ─────────────────────────────────────────────────────────────────

describe("who may do what (§3)", () => {
  it("401 without a session, on every route", async () => {
    as("nobody");
    for (const c of everyRoute()) expect(await status(c())).toBe(401);
  });

  it("connect, link, disconnect, sync now and mapping are the admin's alone: a board seat, a billing manager and an owner get 403", async () => {
    const admin = [() => linkToken(), () => connect(), () => disconnect("c-demo"), () => syncNow("c-demo"), () => patchAccount("a-chk", { name: "X" })];
    for (const who of ["board", "billing", "manager", "owner", "pending", "outsider"]) {
      as(who);
      for (const c of admin) expect(await status(c()), who).toBe(403);
    }
    expect(state.writes).toEqual([]);
    expect(plaid.calls).toEqual([]);
  });

  it("the feed: an admin and a board seat read it; a billing manager, a manager and an owner do not", async () => {
    for (const who of ["admin", "board"]) {
      as(who);
      expect((await feed()).transactions.length).toBeGreaterThan(0);
    }
    for (const who of ["billing", "manager", "owner", "pending", "outsider"]) {
      as(who);
      expect(await status(feed()), who).toBe(403);
    }
  });

  it("the feed before any bank is connected is empty, and never asks for rows of no accounts", async () => {
    state.db.bank_accounts = [];
    expect(await feed({ page: "1", limit: "25" })).toEqual({ transactions: [], groups: [], names: true, page: 1, limit: 25, hasMore: false });
    expect(await feed({ match_kind: "none", pending: "false" })).toMatchObject({ transactions: [], hasMore: false });
  });

  it("act on the feed (note, ignore, expense): an admin and a board seat; not a billing manager", async () => {
    as("board");
    await expect(patchTx("t1", { note: "mowing" })).resolves.toMatchObject({ transaction: { note: "mowing" } });
    as("billing");
    expect(await status(patchTx("t1", { note: "no" }))).toBe(403);
    as("owner");
    expect(await status(patchTx("t1", { note: "no" }))).toBe(403);
  });

  it("accounts: books for an admin and a board seat; owners get owner-visible active accounts, balance and trend only; a billing manager gets 403", async () => {
    for (const who of ["admin", "board"]) {
      as(who);
      const r = await accounts();
      expect(r.view).toBe("books");
      // Plaid keys are set and this is not the demo: Connect opens Plaid Link.
      expect(r.sampleBank).toBe(false);
      expect(r.accounts.map((a: any) => a.id)).toEqual(["a-hid", "a-old", "a-chk", "a-sav"]);
      expect(r.accounts[3]).toMatchObject({ fund: RES, fundName: "Reserve", balance_current: 5000, owner_visible: false });
      expect(r.connections.map((c: any) => c.id)).toEqual(["c-demo"]);
      expect(r.fundVsBank.find((f: any) => f.fundId === RES)).toMatchObject({ fund: 0, bank: 5000, difference: 5000 });
      expect(r.fundVsBank.find((f: any) => f.fundId === OP)).toMatchObject({ fund: 550, bank: 1000 });
    }
    as("owner");
    const o = await accounts();
    expect(o.view).toBe("owner");
    expect(o.accounts).toHaveLength(1);
    expect(Object.keys(o.accounts[0]).sort()).toEqual(["balance_at", "balance_current", "id", "mask", "name", "subtype", "trend"]);
    expect(o).not.toHaveProperty("connections");
    expect(o).not.toHaveProperty("fundVsBank");
    expect(o.accounts[0].trend).toHaveLength(30);
    expect(o.accounts[0].trend.at(-1)).toEqual({ date: "2026-12-05", balance: 1000 });
    for (const who of ["billing", "manager", "pending", "outsider"]) {
      as(who);
      expect(await status(accounts()), who).toBe(403);
    }
  });

  it("404 module_off below Track, after the role is decided", async () => {
    table("hoa_organizations")[0]!.modules = { finance_level: "collect" };
    for (const c of everyRoute()) expect(await status(c())).toBe(404);
    as("owner");
    expect(await status(accounts())).toBe(404);
    // A caller without the right hears 403, not what the community's level is.
    expect(await status(linkToken())).toBe(403);
    expect(state.writes).toEqual([]);
  });

  it("another community's rows are not reachable", async () => {
    expect(await status(disconnect("c-demo", OTHER))).toBe(403);
    expect(await status(feed({ account: "a-theirs" }))).toBe(404);
    expect(await status(patchTx("t-theirs", { note: "x" }))).toBe(404);
    expect(await status(patchAccount("a-theirs", { name: "x" }))).toBe(404);
    expect((await feed()).transactions.map((t: any) => t.id)).not.toContain("t-theirs");
  });
});

// ── Before the schema is applied ────────────────────────────────────────────

describe("before the bank schema is applied", () => {
  it("every route answers 409 bank_not_available, never a 500, and writes nothing", async () => {
    state.schemaMissing = true;
    for (const [i, c] of everyRoute().entries()) {
      const e = await c().catch((x: any) => x);
      expect(e.statusCode, `route ${i}`).toBe(409);
      expect(e.data).toMatchObject({ reason: "bank_not_available" });
    }
    as("owner");
    expect(await status(accounts())).toBe(409);
    expect(state.writes).toEqual([]);
    expect(plaid.calls).toEqual([]);
  });
});

// ── Link token ──────────────────────────────────────────────────────────────

describe("POST bank/link-token", () => {
  it("a token for transactions, 730 days, tied to the org; update mode passes the access token and no products", async () => {
    const r = await linkToken();
    expect(r).toEqual({ demo: false, provider: "plaid", linkToken: "link-sandbox-0000000000000000", expiration: "2026-12-05T16:00:00Z" });
    expect(plaid.calls[0]).toMatchObject({ path: "/link/token/create", body: { products: ["transactions"], transactions: { days_requested: 730 }, user: { client_user_id: `org:${ORG}` } } });

    const { sealCredentials, connectionKeysFrom } = await import("#core/server/utils/connection-secrets");
    table("hoa_connections").push({
      id: "c-plaid", organization: ORG, category: "bank_feed", provider: "plaid", label: "Bank", status: "failing", settings: null,
      secret: sealCredentials({ accessToken: "access-sandbox-fixture-0001", itemId: "item-fixture-0001" }, ORG, connectionKeysFrom(KEY)).sealed,
    });
    plaid.calls = [];
    const again = await linkToken({ connectionId: "c-plaid" });
    expect(leaks(again)).toEqual([]);
    expect(plaid.calls[0]!.body).toMatchObject({ access_token: "access-sandbox-fixture-0001" });
    expect(plaid.calls[0]!.body.products).toBeUndefined();
    expect(await status(linkToken({ connectionId: "c-demo" }))).toBe(404);
    expect(await status(linkToken({ connectionId: "nope" }))).toBe(404);
  });

  it("the demo community, and a server with no Plaid keys, get { demo: true }", async () => {
    expect(await linkToken({}, DEMO)).toEqual({ demo: true });
    runtime = { ...runtime, plaidClientId: "", plaidSecret: "" };
    expect(await linkToken()).toEqual({ demo: true });
    expect(plaid.calls).toEqual([]);
  });

  it("a Plaid failure answers 502 with our reason, not Plaid's text", async () => {
    plaid.fail["/link/token/create"] = 500;
    const e = await linkToken().catch((x) => x);
    expect(e).toMatchObject({ statusCode: 502, data: { reason: "provider_down" } });
    expect(JSON.stringify(e.data)).not.toContain("secret-ish");
  });
});

// ── Connect ─────────────────────────────────────────────────────────────────

describe("POST bank/connections", () => {
  it("exchanges the token, seals it for this org, authors in a second write, syncs inline, and writes bank_connected", async () => {
    const r = await connect();
    expect(leaks(r)).toEqual([]);
    expect(r.connection).toMatchObject({ provider: "plaid", label: "First Platypus Bank", status: "active", institution: "ins_fixture_1" });
    expect(r.accounts.map((a: any) => [a.name, a.mask])).toEqual([["Plaid Checking", "0000"], ["Plaid Saving", "1111"]]);
    expect(r.recorded).toBe(true);
    expect(r).not.toHaveProperty("syncError");

    const stored = rowOf("hoa_connections", r.connection.id)!;
    expect(stored).toMatchObject({ organization: ORG, category: "bank_feed", provider: "plaid", external_id: "item-fixture-0001", institution: "ins_fixture_1", user_created: "uA" });
    const { openCredentials, connectionKeysFrom } = await import("#core/server/utils/connection-secrets");
    expect(openCredentials(stored.secret, ORG, connectionKeysFrom(KEY))).toEqual({ accessToken: "access-sandbox-fixture-0001", itemId: "item-fixture-0001" });
    expect(() => openCredentials(stored.secret, OTHER, connectionKeysFrom(KEY))).toThrow();
    expect(state.writes.filter((w: string) => w.endsWith("hoa_connections")).slice(0, 2)).toEqual(["create:hoa_connections", "update:hoa_connections"]);
    // The first sync ran: the feed has rows, the cursor moved.
    expect(table("bank_transactions").filter((t) => t.account !== "a-chk" && t.organization === ORG).length).toBeGreaterThan(0);
    expect(stored.sync_cursor).toBe("cursor-fixture-3");

    const [entry] = state.ledger;
    expect(entry).toMatchObject({ event_type: "bank_connected", visibility: "board", organization: ORG, actor_user: "uA" });
    expect(entry.summary).toBe("First Platypus Bank connected: Plaid Checking ••0000, Plaid Saving ••1111.");
  });

  it("a replayed clientKey returns the first answer and exchanges nothing", async () => {
    const first = await connect();
    plaid.calls = [];
    state.writes = [];
    const again = await connect();
    expect(again).toMatchObject({ connection: first.connection, accounts: first.accounts, replayed: true });
    expect(plaid.calls).toEqual([]);
    expect(state.writes).toEqual([]);
    expect(state.ledger).toHaveLength(1);
  });

  it("a duplicate Item (same institution, a shared account mask) is refused, and the new Item is removed at Plaid", async () => {
    await connect();
    plaid.calls = [];
    const before = table("hoa_connections").length;
    const e = await connect({ clientKey: "key-new-0002" }).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 409, data: { reason: "duplicate_item" } });
    expect(table("hoa_connections")).toHaveLength(before);
    expect(plaid.calls.map((c) => c.path)).toEqual(["/item/public_token/exchange", "/item/get", "/accounts/get", "/item/remove"]);
  });

  it("another institution is not a duplicate: a second bank is a second row", async () => {
    await connect();
    plaid.item = "ins_other_bank";
    const second = await connect({ clientKey: "key-new-0003" });
    expect(second.connection.institution).toBe("ins_other_bank");
    expect(table("hoa_connections").filter((c) => c.provider === "plaid")).toHaveLength(2);
  });

  it("a failure after the exchange removes the Item again (it would be billed), and writes no row", async () => {
    runtime = { ...runtime, connectionsSecretKey: "" };
    const e = await connect().catch((x) => x);
    expect(e).toMatchObject({ statusCode: 503 });
    expect(plaid.calls.at(-1)!.path).toBe("/item/remove");
    expect(table("hoa_connections").filter((c) => c.provider === "plaid")).toHaveLength(0);
  });

  it("a first sync that fails keeps the connection and says why (our reason code)", async () => {
    plaid.fail["/transactions/sync"] = 500;
    const r = await connect();
    expect(r.syncError).toBe("provider_down");
    expect(rowOf("hoa_connections", r.connection.id)).toBeDefined();
    expect(JSON.stringify(r)).not.toContain("secret-ish");
  });

  it("a missing clientKey or publicToken is a 400", async () => {
    expect(await reason(connect({ clientKey: "" }))).toBe("client_key_required");
    expect(await reason(connect({ clientKey: "short" }))).toBe("client_key_required");
    expect(await reason(connect({ publicToken: "" }))).toBe("public_token_required");
    expect(plaid.calls).toEqual([]);
  });

  it("the demo community connects the sample bank only; Plaid is 403 demo_sample_only", async () => {
    as("admin");
    expect(await reason(connect({}, DEMO))).toBe("demo_sample_only");
    const r = await connect({ demo: true, publicToken: undefined }, DEMO);
    expect(r.connection).toMatchObject({ provider: "demo", label: "Sample bank" });
    expect(r.accounts.length).toBe(2);
    expect(plaid.calls).toEqual([]);
    expect(rowOf("hoa_connections", r.connection.id)!.user_created).toBe("uA");
  });

  it("the sample bank is also offered when the server has no Plaid keys, and refused when it has them", async () => {
    expect(await reason(connect({ demo: true, publicToken: undefined, clientKey: "key-demo-0001" }))).toBe("demo_unavailable");
    runtime = { ...runtime, plaidClientId: "" };
    table("hoa_connections").length = 0;
    const r = await connect({ demo: true, publicToken: undefined, clientKey: "key-demo-0001" });
    expect(r.connection.provider).toBe("demo");
    expect(await reason(connect({ demo: true, publicToken: undefined, clientKey: "key-demo-0002" }))).toBe("duplicate_demo");
  });
});

// ── Disconnect and sync ─────────────────────────────────────────────────────

describe("DELETE bank/connections/:id", () => {
  it("calls /item/remove first, then deletes the row; accounts become disconnected, history stays; writes bank_disconnected", async () => {
    const c = await connect();
    state.writes = [];
    const r = await disconnect(c.connection.id);
    expect(r).toMatchObject({ deleted: c.connection.id, recorded: true });
    expect(state.writes.indexOf("plaid:/item/remove")).toBeGreaterThanOrEqual(0);
    expect(state.writes.indexOf("plaid:/item/remove")).toBeLessThan(state.writes.indexOf("delete:hoa_connections"));
    expect(rowOf("hoa_connections", c.connection.id)).toBeUndefined();
    const mine = c.accounts.map((a: any) => rowOf("bank_accounts", a.id)!);
    expect(mine.every((a) => a.status === "disconnected" && a.connection === null)).toBe(true);
    expect(table("bank_transactions").filter((t) => mine.some((a) => a.id === t.account)).length).toBeGreaterThan(0);
    expect(state.ledger.at(-1)).toMatchObject({ event_type: "bank_disconnected", visibility: "board" });
    expect(state.ledger.at(-1).summary).toBe("First Platypus Bank disconnected; its history stays.");
  });

  it("a failed removal answers 502 and keeps the row, the accounts and the secret", async () => {
    const c = await connect();
    plaid.fail["/item/remove"] = 500;
    state.writes = [];
    const e = await disconnect(c.connection.id).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 502 });
    expect(JSON.stringify(e.data)).not.toContain("secret-ish");
    expect(rowOf("hoa_connections", c.connection.id)).toBeDefined();
    expect(rowOf("hoa_connections", c.connection.id)!.secret).toMatch(/^cs1\./);
    expect(c.accounts.every((a: any) => rowOf("bank_accounts", a.id)!.status === "active")).toBe(true);
    expect(state.writes.filter((w: string) => w.startsWith("delete") || w.startsWith("updateMany"))).toEqual([]);
  });

  it("the sample bank has no Item to remove: no Plaid call", async () => {
    plaid.calls = [];
    await expect(disconnect("c-demo")).resolves.toMatchObject({ deleted: "c-demo" });
    expect(plaid.calls).toEqual([]);
    expect(rowOf("bank_accounts", "a-chk")!.status).toBe("disconnected");
  });

  it("404 for a connection that is not a bank connection of this community", async () => {
    table("hoa_connections").push({ id: "c-door", organization: ORG, category: "access_control", provider: "demo", label: "Door", status: "active" });
    expect(await status(disconnect("c-door"))).toBe(404);
    expect(await status(disconnect("nope"))).toBe(404);
  });
});

describe("POST bank/connections/:id/sync", () => {
  it("syncs, then answers 429 with Retry-After for ten minutes", async () => {
    const c = await connect();
    const e = ev({ body: { orgId: ORG }, params: { id: c.connection.id } });
    const err = await h.syncNow!(e).catch((x) => x);
    expect(err).toMatchObject({ statusCode: 429, data: { reason: "sync_too_soon" } });
    expect(Number((e as any).__headers["Retry-After"])).toBeGreaterThan(0);
    expect(Number((e as any).__headers["Retry-After"])).toBeLessThanOrEqual(600);

    const old = new Date(Date.now() - 11 * 60_000).toISOString();
    Object.assign(rowOf("hoa_connections", c.connection.id)!, { last_synced_at: old, last_attempt_at: old });
    plaid.calls = [];
    const r = await syncNow(c.connection.id);
    expect(r.synced).toMatchObject({ created: 0, updated: 0, removed: 0 });
    expect(plaid.calls.map((p) => p.path)).toContain("/transactions/sync");
  });

  it("a never-synced connection syncs at once; a Plaid failure is 502 with our reason", async () => {
    await expect(syncNow("c-demo")).resolves.toHaveProperty("synced");
    const c = await connect({ clientKey: "key-new-0009" });
    Object.assign(rowOf("hoa_connections", c.connection.id)!, { last_synced_at: null, last_attempt_at: null });
    plaid.fail["/transactions/sync"] = 500;
    expect(await reason(syncNow(c.connection.id))).toBe("provider_down");
  });

  it("404 for another community's or a missing connection", async () => {
    expect(await status(syncNow("nope"))).toBe(404);
  });
});

// ── Accounts ────────────────────────────────────────────────────────────────

describe("PATCH bank/accounts/:id", () => {
  it("maps an account to a fund, writes bank_account_mapped, and leaves nothing else changed", async () => {
    const r = await patchAccount("a-chk", { fund: RES });
    expect(r.account).toMatchObject({ id: "a-chk", fund: RES });
    // Mapped to a fund other than Operating without saying: owners no longer see the balance (Decided 2).
    expect(rowOf("bank_accounts", "a-chk")).toMatchObject({ fund: RES, receives_payments: true, owner_visible: false });
    expect(state.ledger).toHaveLength(1);
    expect(state.ledger[0]).toMatchObject({ event_type: "bank_account_mapped", visibility: "board" });
    expect(state.ledger[0].summary).toBe("Operating checking ••1234 now holds the Reserve fund.");
    // The same fund again changes nothing.
    expect(await reason(patchAccount("a-chk", { fund: RES }))).toBe("nothing_to_change");
  });

  it("an admin who says owner_visible keeps it when mapping to a reserve", async () => {
    await patchAccount("a-chk", { fund: RES, owner_visible: true });
    expect(rowOf("bank_accounts", "a-chk")).toMatchObject({ fund: RES, owner_visible: true });
  });

  it("the books view says when Connect adds the sample bank: the demo community, or no Plaid keys", async () => {
    runtime = { ...runtime, plaidClientId: "" };
    expect((await accounts()).sampleBank).toBe(true);
  });

  it("null reads as Operating", async () => {
    await patchAccount("a-sav", { fund: null });
    expect(rowOf("bank_accounts", "a-sav")!.fund).toBeNull();
    expect(state.ledger[0].summary).toBe("Reserve savings ••5678 now holds the Operating fund.");
  });

  it("refuses a closed fund, another community's fund and a made-up one", async () => {
    for (const fund of [OLD, THEIRS, "nope", 7]) expect(await reason(patchAccount("a-chk", { fund }))).toBe("bad_fund");
    expect(state.ledger).toEqual([]);
  });

  it("receives_payments clears every other account's flag (at most one)", async () => {
    await patchAccount("a-sav", { receives_payments: true });
    expect(table("bank_accounts").filter((a) => a.organization === ORG && a.receives_payments).map((a) => a.id)).toEqual(["a-sav"]);
    expect(rowOf("bank_accounts", "a-theirs")!.receives_payments).toBe(false);
  });

  it("owner_visible, hide and show, rename; a disconnected account stays disconnected", async () => {
    await patchAccount("a-sav", { owner_visible: true });
    await patchAccount("a-sav", { status: "hidden" });
    await patchAccount("a-sav", { status: "active", name: "  Reserve  " });
    expect(rowOf("bank_accounts", "a-sav")).toMatchObject({ owner_visible: true, status: "active", name: "Reserve" });
    expect(await reason(patchAccount("a-old", { status: "active" }))).toBe("account_disconnected");
    expect(await reason(patchAccount("a-sav", { status: "disconnected" }))).toBe("bad_status");
    expect(await reason(patchAccount("a-sav", { name: "" }))).toBe("bad_name");
    expect(await reason(patchAccount("a-sav", { name: "x".repeat(121) }))).toBe("bad_name");
    expect(await reason(patchAccount("a-sav", {}))).toBe("nothing_to_change");
    expect(state.ledger).toEqual([]);
  });
});

// ── The feed ────────────────────────────────────────────────────────────────

describe("GET bank/transactions", () => {
  it("newest first, numbers not text, rows of hidden accounts left out, no secrets", async () => {
    const r = await feed();
    expect(r.transactions.map((t: any) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t6", "t8", "t7"]);
    expect(r.transactions[0]).toMatchObject({ id: "t1", account: "a-chk", accountName: "Operating checking", amount: -100, date: "2026-12-05", match_kind: "none" });
    expect(r.hasMore).toBe(false);
    expect(leaks(r)).toEqual([]);
  });

  it("filters by account, match kind, dates and pending", async () => {
    const ids = async (q: any) => (await feed(q)).transactions.map((t: any) => t.id);
    expect(await ids({ account: "a-sav" })).toEqual(["t4"]);
    expect(await ids({ match_kind: "transfer" })).toEqual(["t7"]);
    expect(await ids({ from: "2026-12-03", to: "2026-12-04" })).toEqual(["t2", "t3"]);
    expect(await ids({ pending: "true" })).toEqual(["t3"]);
    expect(await ids({ pending: "false", account: "a-chk", from: "2026-12-05" })).toEqual(["t1"]);
    for (const q of [{ match_kind: "x" }, { from: "yesterday" }, { to: "2026-13-1" }, { pending: "maybe" }]) expect(await reason(feed(q))).toBe("bad_filter");
    expect(await status(feed({ account: "a-hid" }))).toBe(404);
  });

  it("pages with hasMore", async () => {
    const p1 = await feed({ limit: 3 });
    expect(p1.transactions.map((t: any) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(p1.hasMore).toBe(true);
    const p3 = await feed({ limit: 3, page: 3 });
    expect(p3.transactions.map((t: any) => t.id)).toEqual(["t7"]);
    expect(p3.hasMore).toBe(false);
  });

  it("shows removed rows as removed (flagged, not hidden)", async () => {
    const r = await feed();
    expect(r.transactions.find((t: any) => t.id === "t6").removed_at).toBe("2026-12-02T00:00:00.000Z");
  });
});

describe("PATCH bank/transactions/:id", () => {
  it("a note, trimmed; null clears it; 500 characters at most", async () => {
    expect((await patchTx("t1", { note: "  Lawn  " })).transaction.note).toBe("Lawn");
    expect((await patchTx("t1", { note: null })).transaction.note).toBeNull();
    expect(await reason(patchTx("t1", { note: "x".repeat(501) }))).toBe("bad_note");
    expect(await reason(patchTx("t1", {}))).toBe("nothing_to_change");
  });

  it("ignore and put back; a matched row cannot be ignored", async () => {
    const r = await patchTx("t1", { match_kind: "ignored" });
    expect(r.transaction).toMatchObject({ match_kind: "ignored", matched_by: "uA" });
    expect((await patchTx("t1", { match_kind: "none" })).transaction).toMatchObject({ match_kind: "none", matched_by: null, matched_at: null });
    expect(await reason(patchTx("t7", { match_kind: "ignored" }))).toBe("already_matched");
    expect(await reason(patchTx("t8", { match_kind: "none" }))).toBe("already_matched");
    expect(await reason(patchTx("t1", { match_kind: "deposit" }))).toBe("bad_match_kind");
  });

  it("links a paid expense of the same amount, and unlinks it", async () => {
    const r = await patchTx("t1", { expense: "e-100" });
    expect(r.transaction).toMatchObject({ match_kind: "expense", expense: "e-100", matched_by: "uA" });
    expect(rowOf("bank_transactions", "t1")).toMatchObject({ match_kind: "expense", expense: "e-100" });
    const u = await patchTx("t1", { expense: null });
    expect(u.transaction).toMatchObject({ match_kind: "none", expense: null });
    // `none` also unlinks an expense.
    await patchTx("t1", { expense: "e-100" });
    expect((await patchTx("t1", { match_kind: "none" })).transaction).toMatchObject({ match_kind: "none", expense: null });
  });

  it("refuses an unpaid, another community's, a different-amount or made-up expense, and an inflow", async () => {
    for (const expense of ["e-open", "e-other", "e-50", "nope"]) expect(await reason(patchTx("t1", { expense }))).toBe("bad_expense");
    expect(await reason(patchTx("t2", { expense: "e-100" }))).toBe("bad_expense");
    expect(rowOf("bank_transactions", "t1")!.match_kind).toBe("none");
  });

  it("an expense already linked to another row is 409; a removed row cannot be linked; deposit and transfer matches are not undone here", async () => {
    await patchTx("t1", { expense: "e-100" });
    rowOf("bank_transactions", "t6")!.amount = "-100.00";
    expect(await status(patchTx("t6", { expense: "e-100b" }))).toBe(409);
    rowOf("bank_transactions", "t3")!.amount = "-100.00";
    expect(await reason(patchTx("t3", { expense: "e-100" }))).toBe("expense_taken");
    expect(await reason(patchTx("t7", { expense: "e-100b" }))).toBe("already_matched");
    expect(rowOf("bank_transactions", "t7")).toMatchObject({ match_kind: "transfer", transfer: "tr1" });
  });
});

// ── Stripe Financial Connections (spec-bank-feed-stripe §7) ──────────────────

const SESSION = "fcsess_TestSession0001";
const HOLDER = "cus_TestHolder0001";

function fcAccount(id: string, last4: string, extra: Row = {}): Row {
  const row = (n: number, at: number) => ({ id: `fctxn_${id}_${n}`, account: id, amount: -1000 * n, description: `Row ${n}`, status: "posted", transacted_at: at });
  return (fc.accounts[id] = {
    id, status: "active", display_name: `Stripe ${last4}`, last4, subcategory: "checking", institution_name: "StripeBank",
    balance: { as_of: 1797537986, type: "cash", current: { usd: 87000 }, cash: { available: { usd: 88000 } } },
    transaction_refresh: { id: `fctxnref_${id}`, status: "succeeded" },
    rows: [row(1, Date.parse("2026-11-10T12:00:00Z") / 1000)],
    ...extra,
  });
}

function fcSession(accounts: Row[], id = SESSION, customer = HOLDER) {
  fc.sessions[id] = { id, account_holder: { type: "customer", customer }, accounts: { data: accounts, has_more: false } };
}

const useStripe = () => (runtime = { ...runtime, stripeSecretKeyTest: "sk_test_fixture", plaidClientId: "", plaidSecret: "" });
const connectFc = (body: any = {}) => connect({ publicToken: undefined, institutionName: undefined, sessionId: SESSION, ...body });
const forget = (id: string) => call("disconnect", { query: { orgId: ORG, forget: "true" }, params: { id } });
const opened = async (row: Row) => {
  const { openCredentials, connectionKeysFrom } = await import("#core/server/utils/connection-secrets");
  return openCredentials(row.secret, ORG, connectionKeysFrom(KEY));
};
const fcRows = () => table("hoa_connections").filter((c) => c.provider === "stripe_fc");

/** A connected Stripe bank with two accounts. */
async function connected() {
  useStripe();
  fcSession([fcAccount("fca_A", "1111"), fcAccount("fca_B", "2222")]);
  const r = await connectFc();
  fc.calls = [];
  state.writes = [];
  return r;
}

describe("Stripe: link-token", () => {
  it("answers a client secret for the community's holder in its mode, and stores it nowhere", async () => {
    useStripe();
    expect(await linkToken()).toEqual({ demo: false, provider: "stripe_fc", testMode: true, clientSecret: "fcsess_client_secret_FAKE" });
    expect(fc.calls).toEqual(["customer", `session test ${HOLDER}`]);
    expect(JSON.stringify(state.db)).not.toContain("client_secret_FAKE");
  });

  it("a reconnect is a new Session for the row's own holder and mode", async () => {
    const c = await connected();
    fc.mode = "live";
    await linkToken({ connectionId: c.connection.id });
    expect(fc.calls).toEqual([`session test ${HOLDER}`]);
  });

  it("a mode without a key, and no Plaid, offers the sample bank", async () => {
    useStripe();
    fc.mode = "live";
    expect(await linkToken()).toEqual({ demo: true });
    expect(await reason(connect({ demo: true, publicToken: undefined }))).toBe("demo_unavailable");
    expect((await accounts()).sampleBank).toBe(false);
  });
});

describe("Stripe: connect", () => {
  it("reads the accounts from Stripe, seals them with the mode, subscribes, syncs under the lock and leaks nothing", async () => {
    useStripe();
    fcSession([fcAccount("fca_A", "1111"), fcAccount("fca_B", "2222")]);
    const r = await connectFc();
    expect(leaks(r)).toEqual([]);
    expect(r.connection).toMatchObject({ provider: "stripe_fc", label: "StripeBank", institution: "StripeBank", status: "active" });
    expect(r).not.toHaveProperty("syncError");
    const row = rowOf("hoa_connections", r.connection.id)!;
    expect(await opened(row)).toEqual({ mode: "test", customer: HOLDER, accounts: "fca_A,fca_B" });
    expect(row).toMatchObject({ external_id: SESSION, user_created: "uA", syncing_since: null });
    expect(row.last_attempt_at).toBeTruthy();
    expect(row.last_synced_at).toBeTruthy();
    expect(fc.calls).toEqual(expect.arrayContaining(["subscribe fca_A", "subscribe fca_B", "list fca_A", "list fca_B"]));
    expect(r.accounts.map((a: any) => a.mask)).toEqual(["1111", "2222"]);
    expect(state.ledger[0]).toMatchObject({ event_type: "bank_connected" });
  });

  it("refuses a Session held by another community's Customer, a made-up id and an empty pick", async () => {
    useStripe();
    fcSession([fcAccount("fca_A", "1111")], SESSION, "cus_Someone");
    expect(await reason(connectFc())).toBe("session_not_ours");
    expect(await reason(connectFc({ sessionId: "not-a-session" }))).toBe("invalid_session");
    fcSession([]);
    expect(await reason(connectFc())).toBe("no_accounts");
    expect(fcRows()).toEqual([]);
    expect(fc.calls.filter((c) => c.startsWith("subscribe"))).toEqual([]);
  });

  it("a duplicate bank is refused and only the new accounts are disconnected", async () => {
    await connected();
    fcSession([fcAccount("fca_C", "1111")], "fcsess_again");
    expect(await reason(connectFc({ clientKey: "key-new-0002", sessionId: "fcsess_again" }))).toBe("duplicate_item");
    expect(fc.calls).toContain("disconnect fca_C");
    // The same Session again under a new key: nothing already read is disconnected.
    fc.calls = [];
    expect(await reason(connectFc({ clientKey: "key-new-0003" }))).toBe("duplicate_item");
    expect(fc.calls.filter((c) => c.startsWith("disconnect"))).toEqual([]);
    expect(fcRows()).toHaveLength(1);
  });

  it("a subscribe failure, or a create that fails after the row was made, leaves no row and no live account", async () => {
    useStripe();
    fcSession([fcAccount("fca_A", "1111")]);
    fc.fail.add("subscribe");
    const e = await connectFc().catch((x) => x);
    expect(e).toMatchObject({ statusCode: 502 });
    expect(JSON.stringify(e.data)).not.toContain("secret-ish");
    expect(fc.calls.at(-1)).toBe("disconnect fca_A");

    fc.fail.clear();
    fc.calls = [];
    fcSession([fcAccount("fca_A", "1111")]);
    state.failAfterCreate = true;
    await expect(connectFc()).rejects.toThrow("read back failed");
    expect(fcRows()).toEqual([]);
    expect(fc.calls.at(-1)).toBe("disconnect fca_A");
  });

  it("503 when the mode has no key", async () => {
    useStripe();
    fc.mode = "live";
    fcSession([fcAccount("fca_A", "1111")]);
    expect(await reason(connectFc())).toBe("stripe_fc_not_configured");
  });
});

describe("Stripe: reconnect", () => {
  it("re-points by last four and kind, cuts over after the newest posted row, and disconnects the old link", async () => {
    const c = await connected();
    const id = c.connection.id;
    const chk = c.accounts.find((a: any) => a.mask === "1111")!.id;
    const sav = c.accounts.find((a: any) => a.mask === "2222")!.id;
    table("bank_transactions").push({ id: "p1", organization: ORG, account: chk, external_id: "fctxn_pending", date: "2026-11-09", pending: true, removed_at: null, match_kind: "none" });
    rowOf("hoa_connections", id)!.status = "failing";
    const row = (n: number, day: string) => ({ id: `fctxn_new_${n}`, account: "fca_C", amount: -500, description: "New", status: "posted", transacted_at: Date.parse(`${day}T12:00:00Z`) / 1000 });
    fcSession([fcAccount("fca_C", "1111", { rows: [row(1, "2026-11-10"), row(2, "2026-11-11")] })], "fcsess_re");

    const r = await connectFc({ connectionId: id, sessionId: "fcsess_re", clientKey: "key-re-00001" });
    expect(leaks(r)).toEqual([]);
    expect(r.connection).toMatchObject({ id, status: "active" });
    expect(fcRows()).toHaveLength(1);
    expect(rowOf("bank_accounts", chk)).toMatchObject({ external_id: "fca_C", status: "active" });
    expect(rowOf("bank_accounts", sav)).toMatchObject({ status: "disconnected", connection: null });
    expect(await opened(rowOf("hoa_connections", id)!)).toMatchObject({ mode: "test", accounts: "fca_C" });
    expect(JSON.parse(rowOf("hoa_connections", id)!.sync_cursor).from).toEqual({ fca_C: "2026-11-11" });
    const external = table("bank_transactions").map((t) => t.external_id);
    expect(external).toContain("fctxn_new_2");
    expect(external).not.toContain("fctxn_new_1");
    expect(rowOf("bank_transactions", "p1")!.removed_at).toBeTruthy();
    expect(fc.calls).toEqual(expect.arrayContaining(["disconnect fca_A", "disconnect fca_B"]));
    expect(fc.calls).not.toContain("disconnect fca_C");
    // A replayed key writes nothing.
    state.writes = [];
    await expect(connectFc({ connectionId: id, sessionId: "fcsess_re", clientKey: "key-re-00001" })).resolves.toMatchObject({ replayed: true });
    expect(state.writes).toEqual([]);
  });

  it("names a stopped account by our id (not a hidden one), and a reconnect clears it", async () => {
    const c = await connected();
    const id = c.connection.id;
    const sav = c.accounts.find((a: any) => a.mask === "2222")!.id;
    const row = () => rowOf("hoa_connections", id)!;
    row().settings = { ...row().settings, stopped: ["fca_B"] };
    const stopped = async () => (await accounts()).connections.find((x: any) => x.id === id).stopped;
    const answer = await accounts();
    expect(await stopped()).toEqual([sav]);
    expect(leaks(answer)).toEqual([]);
    expect(JSON.stringify(answer)).not.toContain("fca_");
    rowOf("bank_accounts", sav)!.status = "hidden";
    expect(await stopped()).toEqual([]);

    rowOf("bank_accounts", sav)!.status = "active";
    fcSession([fcAccount("fca_C", "1111"), fcAccount("fca_D", "2222")], "fcsess_re");
    const r = await connectFc({ connectionId: id, sessionId: "fcsess_re", clientKey: "key-re-00004" });
    expect(r.connection.stopped).toEqual([]);
    expect(row().settings.stopped).toEqual([]);
  });

  it("refuses another bank, a held lock and a row that is not Stripe's", async () => {
    const c = await connected();
    fcSession([fcAccount("fca_Z", "1111", { institution_name: "Other Bank" })], "fcsess_re");
    const re = (connectionId: string) => connectFc({ connectionId, sessionId: "fcsess_re", clientKey: "key-re-00002" });
    expect(await reason(re(c.connection.id))).toBe("wrong_bank");
    expect(fc.calls).toContain("disconnect fca_Z");
    rowOf("hoa_connections", c.connection.id)!.syncing_since = new Date().toISOString();
    expect(await reason(re(c.connection.id))).toBe("sync_too_soon");
    expect(await status(re("c-demo"))).toBe(404);
    expect(await reason(connect({ connectionId: c.connection.id, clientKey: "key-re-00003" }))).toBe("session_required");
  });
});

describe("Stripe: disconnect, forget, pause and sweep", () => {
  it("disconnect removes each account before the row; a failed removal keeps it", async () => {
    const c = await connected();
    fc.fail.add("disconnect");
    expect(await status(disconnect(c.connection.id))).toBe(502);
    expect(fcRows()).toHaveLength(1);
    fc.fail.clear();
    await expect(disconnect(c.connection.id)).resolves.toMatchObject({ deleted: c.connection.id });
    expect(fc.calls).toEqual(expect.arrayContaining(["disconnect fca_A", "disconnect fca_B"]));
    expect(fcRows()).toEqual([]);
  });

  it("forget removes a row whose secret won't open, disconnecting by id, and refuses one that opens", async () => {
    const c = await connected();
    expect(await reason(forget(c.connection.id))).toBe("can_disconnect");
    rowOf("hoa_connections", c.connection.id)!.secret = "cs1.broken";
    expect(await reason(disconnect(c.connection.id))).toBe("provider_auth");
    const r = await forget(c.connection.id);
    expect(r).toMatchObject({ deleted: c.connection.id, forgotten: true, mayStillBill: true });
    expect(fc.calls).toEqual(expect.arrayContaining(["disconnect fca_A", "disconnect fca_B"]));
    expect(fcRows()).toEqual([]);
    expect(c.accounts.every((a: any) => rowOf("bank_accounts", a.id)!.status === "disconnected")).toBe(true);
    expect(state.ledger.at(-1)).toMatchObject({ event_type: "bank_disconnected" });
  });

  it("forget is not a way round a missing server key", async () => {
    const c = await connected();
    runtime = { ...runtime, connectionsSecretKey: "" };
    expect(await status(forget(c.connection.id))).toBe(503);
    expect(fcRows()).toHaveLength(1);
  });

  it("pause and the sweep disconnect at Stripe", async () => {
    const c = await connected();
    const { pauseConnections } = await import("#core/server/connections/pause");
    await pauseConnections(ORG, ["bank_feed"]);
    expect(fc.calls).toEqual(["disconnect fca_A", "disconnect fca_B"]);
    expect(rowOf("hoa_connections", c.connection.id)!.status).toBe("paused");

    fc.calls = [];
    rowOf("hoa_connections", c.connection.id)!.date_updated = "2020-01-01T00:00:00.000Z";
    const { sweepConnections } = await import("#core/server/connections/sweep");
    fc.fail.add("disconnect");
    expect((await sweepConnections()).connectionsDeleted).toBe(0);
    fc.fail.clear();
    expect((await sweepConnections()).connectionsDeleted).toBe(1);
    expect(fc.calls).toContain("disconnect fca_A");
  });
});

describe("Stripe: every gate of spec-bank-accounts §3", () => {
  const stripeRoutes = (id: string) => [
    () => linkToken(),
    () => linkToken({ connectionId: id }),
    () => connectFc({ clientKey: "key-gate-0001" }),
    () => connectFc({ clientKey: "key-gate-0002", connectionId: id }),
    () => syncNow(id),
    () => disconnect(id),
    () => forget(id),
  ];

  it("admins only (403), then the Track module (404), with no Stripe call and no write", async () => {
    const id = (await connected()).connection.id;
    for (const who of ["board", "billing", "manager", "owner", "pending", "outsider", "nobody"]) {
      as(who);
      for (const c of stripeRoutes(id)) expect(await status(c()), who).toBe(who === "nobody" ? 401 : 403);
    }
    as("admin");
    table("hoa_organizations")[0]!.modules = { finance_level: "collect" };
    for (const c of stripeRoutes(id)) expect(await status(c())).toBe(404);
    expect(fc.calls).toEqual([]);
    expect(state.writes).toEqual([]);
  });

  it("another community and the demo are refused", async () => {
    const id = (await connected()).connection.id;
    expect(await status(disconnect(id, OTHER))).toBe(403);
    expect(await reason(connect({ publicToken: undefined, sessionId: SESSION }, DEMO))).toBe("demo_sample_only");
    expect(await linkToken({}, DEMO)).toEqual({ demo: true });
    expect(fc.calls).toEqual([]);
  });
});
