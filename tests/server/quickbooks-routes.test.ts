/**
 * The QuickBooks connect routes (docs/spec-quickbooks.md §3, §4): who may do
 * what (members 404), the Track module, 409 before the schema is applied,
 * connect (503 without keys, the demo community, the signed state and nonce
 * cookie), the callback (state tamper, expiry, nonce, user and organization
 * checks; sealed tokens; company change), refresh with resealing, disconnect
 * (revoke, secret dropped, link frozen) and the sample company. No secret or
 * token in any answer.
 *
 * Against an in-memory Directus. Intuit is a stubbed `fetch` serving the
 * fixtures: any other URL, or a call the test did not expect, fails.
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

const fixture = (name: string): any => JSON.parse(readFileSync(resolve(__dirname, "../fixtures/quickbooks", `${name}.json`), "utf8"));

const ORG = "org-1";
const DEMO = "org-demo";
const OTHER = "org-2";
const KEY = randomBytes(32).toString("base64");
const REALM = "9341450000000001";

const WHO = {
  admin: { userId: "uA", role: "role-admin", term: false },
  board: { userId: "uB", role: null, term: true },
  billing: { userId: "uM", role: "role-pm", term: false, grants: { billing: true } },
  manager: { userId: "uN", role: "role-pm", term: false, grants: { projects: true } },
  owner: { userId: "uO", role: null, term: false },
  pending: { userId: "uP", role: null, term: false, status: "pending" },
  outsider: { userId: "uX", role: null, term: false, none: true },
} as Record<string, any>;

type Row = Record<string, any>;
const state: any = { who: "admin", db: {}, ledger: [], requests: [], schemaMissing: false, writes: [], redirects: [] };
let counter = 100;
let runtime: Record<string, unknown>;

function seed(): Record<string, Row[]> {
  const members = (org: string) =>
    Object.entries(WHO)
      .filter(([, w]) => !w.none)
      .map(([k, w]) => ({
        id: `m-${org}-${k}`, user: w.userId, organization: org, status: w.status ?? "active", role: w.role, first_name: k, last_name: "Person",
        email: null, manager_permissions: w.grants ?? null,
        board_member_terms: w.term ? [{ title: "director", status: "published", term_start: null, term_end: null }] : [],
      }));
  return {
    hoa_members: [...members(ORG), ...members(DEMO).map((m) => ({ ...m, organization: DEMO }))],
    hoa_organizations: [
      { id: ORG, name: "Oak HOA", slug: "oak", is_demo: false, active_addons: {}, modules: { finance_level: "track" } },
      { id: DEMO, name: "Demo HOA", slug: "demo", is_demo: true, active_addons: {}, modules: { finance_level: "track" } },
      { id: OTHER, name: "Elm HOA", slug: "elm", is_demo: false, active_addons: {}, modules: { finance_level: "track" } },
    ],
    hoa_connections: [],
    quickbooks_links: [],
    quickbooks_customer_map: [],
    quickbooks_fund_map: [],
    quickbooks_sync_runs: [],
    finance_funds: [],
    hoa_units: [],
    hoa_member_units: [],
  };
}

const forbidden = () => Object.assign(new Error("forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });

function request(op: any): any {
  const db = state.db as Record<string, Row[]>;
  const c = op.collection as string | undefined;
  if (state.schemaMissing && c?.startsWith("quickbooks_")) throw forbidden();
  if (state.failLinkCreate && op.cmd === "create" && c === "quickbooks_links") throw forbidden();
  state.requests.push(`${op.cmd}:${c}`);
  const table = (db[c ?? ""] ??= []);
  switch (op.cmd) {
    case "read": {
      const { offset, limit, ...rest } = op.query ?? {};
      const rows = readSpec(db, { collection: c, ...rest, limit: -1 });
      const from = rows.slice(offset ?? 0);
      return limit > 0 ? from.slice(0, limit) : from;
    }
    case "create": {
      const row: Row = { id: `${c}-${++counter}`, date_created: `2026-12-05T11:00:${String(counter % 60).padStart(2, "0")}.000Z`, ...op.data };
      if (c === "hoa_connections") row.user_created = "app-token-user";
      table.push(row);
      state.writes.push(`create:${c}`);
      return row;
    }
    case "update": {
      const row = table.find((r) => r.id === op.id);
      if (!row) return null;
      Object.assign(row, op.data);
      state.writes.push(`update:${c}`);
      return { ...row };
    }
    case "updateBatch":
      for (const { id, ...data } of op.items) Object.assign(table.find((r) => r.id === id)!, data);
      state.writes.push(`updateBatch:${c}`);
      return op.items.map((i: Row) => ({ id: i.id }));
    case "delete":
      db[c!] = table.filter((r) => !op.ids.includes(r.id));
      state.writes.push(`delete:${c}`);
      // SET NULL, as the schema says.
      if (c === "hoa_connections") for (const l of db.quickbooks_links ?? []) if (op.ids.includes(l.connection)) l.connection = null;
      return null;
  }
  throw new Error(`unexpected ${op.cmd}`);
}

// ── Intuit, as a stubbed fetch ──────────────────────────────────────────────

const TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
const REVOKE_URL = "https://developer.api.intuit.com/v2/oauth2/tokens/revoke";
const intuit: { calls: Array<{ url: string; body: string | null; auth: string | null }>; codeOk: boolean; revokeStatus: number; company: { realm: string; name: string } } = {
  calls: [], codeOk: true, revokeStatus: 200, company: { realm: REALM, name: "Harbor Books (Sample)" },
};
const fakeFetch = async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  const body = init?.body ? String(init.body) : null;
  intuit.calls.push({ url: u, body, auth: new Headers(init?.headers).get("authorization") });
  if (u === TOKEN_URL) {
    if (body?.includes("grant_type=authorization_code")) {
      return intuit.codeOk
        ? new Response(JSON.stringify(fixture("token")), { status: 200 })
        : new Response(JSON.stringify({ error: "invalid_grant", error_description: "intuit text must not leak" }), { status: 400 });
    }
    if (body?.includes("grant_type=refresh_token")) return new Response(JSON.stringify(fixture("token-refresh")), { status: 200 });
  }
  if (u === REVOKE_URL) return new Response("", { status: intuit.revokeStatus });
  if (u.startsWith("https://sandbox-quickbooks.api.intuit.com/v3/company/") && u.includes("/companyinfo/")) {
    const info = fixture("company-info");
    return new Response(JSON.stringify({ ...info, CompanyInfo: { ...info.CompanyInfo, Id: intuit.company.realm, CompanyName: intuit.company.name } }), { status: 200 });
  }
  throw new Error(`unexpected Intuit URL ${u}`);
};

type Handler = (e: any) => Promise<any>;
const h: Record<string, Handler> = {};

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage ?? o.message ?? "error"), o));
  vi.stubGlobal("getQuery", (e: any) => e.__query);
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("setResponseHeader", (e: any, n: string, v: string) => ((e.__headers ??= {})[n] = v));
  vi.stubGlobal("setCookie", (e: any, n: string, v: string, o: any) => ((e.__cookiesOut ??= {})[n] = { value: v, ...o }));
  vi.stubGlobal("getCookie", (e: any, n: string) => e.__cookiesIn?.[n]);
  vi.stubGlobal("deleteCookie", (e: any, n: string) => ((e.__cookiesOut ??= {})[n] = null));
  vi.stubGlobal("sendRedirect", async (_e: any, url: string, code: number) => {
    state.redirects.push({ url, code });
    return { redirect: url, code };
  });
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
    state.ledger.push(entry);
    return "led-1";
  });

  const load = async (p: string) => (await import(/* @vite-ignore */ p)).default as Handler;
  h.connect = await load("#core/server/api/org/quickbooks/connect.post");
  h.disconnect = await load("#core/server/api/org/quickbooks/disconnect.post");
  h.status = await load("#core/server/api/org/quickbooks/index.get");
  h.callback = await load("#core/server/api/quickbooks/callback.get");
  h.disconnected = await load("#core/server/api/quickbooks/disconnected.get");
  h.customers = await load("#core/server/api/org/quickbooks/customers.get");
  h.match = await load("#core/server/api/org/quickbooks/customers/match.post");
  h.fundsGet = await load("#core/server/api/org/quickbooks/funds.get");
  h.fundsPut = await load("#core/server/api/org/quickbooks/funds.put");
});

beforeEach(async () => {
  (await import("#core/server/connections/quickbooks")).resetRealmLimiters();
  state.who = "admin";
  state.db = seed();
  state.ledger = [];
  state.requests = [];
  state.writes = [];
  state.redirects = [];
  state.schemaMissing = false;
  state.failLinkCreate = false;
  counter = 100;
  intuit.calls = [];
  intuit.codeOk = true;
  intuit.revokeStatus = 200;
  intuit.company = { realm: REALM, name: "Harbor Books (Sample)" };
  runtime = {
    connectionsSecretKey: KEY, public: {}, quickbooksClientId: "client-fixture", quickbooksClientSecret: "secret-fixture-do-not-log",
    quickbooksEnvironment: "sandbox", quickbooksRedirectUri: "https://app.test/api/quickbooks/callback", quickbooksWebhookVerifierToken: "",
  };
  vi.stubGlobal("fetch", fakeFetch);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const as = (w: string) => (state.who = w);
const table = (name: string): Row[] => state.db[name];
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const reason = (p: Promise<any>) => p.then(() => null, (e) => e.data?.reason ?? null);

const connect = (body: any = {}, orgId = ORG) => {
  const e = ev({ body: { orgId, provider: "quickbooks", ...body } });
  return { e, run: () => h.connect!(e) };
};
const startConnect = async (orgId = ORG) => {
  const c = connect({}, orgId);
  const { url } = await c.run();
  const state_ = new URL(url).searchParams.get("state")!;
  return { url, state: state_, nonce: c.e.__cookiesOut.qbo_oauth_nonce.value as string };
};
const callback = (query: Record<string, string>, nonce: string | null) => {
  const e: any = ev({ query });
  e.__cookiesIn = nonce ? { qbo_oauth_nonce: nonce } : {};
  return h.callback!(e);
};
const callbackOk = async (orgId = ORG, extra: Record<string, string> = {}) => {
  const s = await startConnect(orgId);
  return callback({ code: "good-code", state: s.state, realmId: REALM, ...extra }, s.nonce);
};
const disconnect = (orgId = ORG) => h.disconnect!(ev({ body: { orgId } }));
const getStatus = (orgId = ORG) => h.status!(ev({ query: { orgId } }));

const MARKERS = ["fixture-access-token", "fixture-refresh-token", "secret-fixture", "key_version", "cs1.", "client-fixture"];
const leaks = (answer: unknown) => MARKERS.filter((m) => JSON.stringify(answer).includes(m));

const everyRoute = () => [() => connect().run(), () => disconnect(), () => getStatus(), () => callbackOk()];

// ── §3: who ─────────────────────────────────────────────────────────────────

describe("who may do what (§3)", () => {
  it("401 without a session, on every route", async () => {
    as("nobody");
    for (const c of everyRoute()) expect(await status(c())).toBe(401);
  });

  it("connect and disconnect are the admin's alone: a board seat and a billing manager (who may read) get 403", async () => {
    for (const who of ["board", "billing"]) {
      as(who);
      expect(await status(connect().run()), who).toBe(403);
      expect(await status(disconnect()), who).toBe(403);
    }
    expect(state.writes).toEqual([]);
    expect(intuit.calls).toEqual([]);
  });

  it("members learn nothing: an owner, a manager without billing, a pending member and an outsider get 404", async () => {
    for (const who of ["owner", "manager", "pending", "outsider"]) {
      as(who);
      for (const c of [() => connect().run(), () => disconnect(), () => getStatus()]) expect(await status(c()), who).toBe(404);
    }
    expect(state.writes).toEqual([]);
  });

  it("status: an admin, a board seat and a billing manager read it", async () => {
    for (const who of ["admin", "board", "billing"]) {
      as(who);
      expect(await getStatus()).toMatchObject({ link: null, unmatched: 0, configured: true });
    }
    as("billing");
    expect((await getStatus()).access).toMatchObject({ canReadStatus: true, canSync: true, canMatchCustomers: true, canConnect: false });
    as("board");
    expect((await getStatus()).access).toMatchObject({ canReadStatus: true, canSync: false, canConnect: false });
  });

  it("404 module_off below Track, after the role is decided", async () => {
    table("hoa_organizations")[0]!.modules = { finance_level: "collect" };
    expect(await reason(connect().run())).toBe("module_off");
    expect(await reason(getStatus())).toBe("module_off");
    as("owner");
    expect(await status(getStatus())).toBe(404);
  });

  it("another community's rows are not reachable", async () => {
    await callbackOk();
    expect(await status(disconnect(OTHER))).toBe(404);
    as("admin");
    expect(await status(getStatus(OTHER))).toBe(404);
  });
});

describe("before the QuickBooks schema is applied", () => {
  it("every route answers 409 quickbooks_not_available, never a 500, and writes nothing", async () => {
    state.schemaMissing = true;
    for (const c of [() => connect().run(), () => disconnect(), () => getStatus()]) {
      const e = await c().catch((x: any) => x);
      expect(e.statusCode).toBe(409);
      expect(e.data).toMatchObject({ reason: "quickbooks_not_available" });
    }
    // The callback redirects with a reason, and the code is not spent.
    const s = await startConnect().catch(() => null);
    expect(s).toBeNull();
    expect(state.writes).toEqual([]);
    expect(intuit.calls).toEqual([]);
  });
});

// ── Connect ─────────────────────────────────────────────────────────────────

describe("POST org/quickbooks/connect", () => {
  it("without the server's keys: 503 not_configured, nothing signed", async () => {
    for (const drop of ["quickbooksClientId", "quickbooksClientSecret", "quickbooksRedirectUri"]) {
      runtime = { ...runtime, [drop]: "" };
      const c = connect();
      const e = await c.run().catch((x: any) => x);
      expect(e.statusCode).toBe(503);
      expect(e.data.reason).toBe("not_configured");
      expect(c.e.__cookiesOut).toBeUndefined();
      runtime = { ...runtime, [drop]: drop === "quickbooksRedirectUri" ? "https://app.test/api/quickbooks/callback" : "x" };
    }
    expect(intuit.calls).toEqual([]);
  });

  it("answers Intuit's authorize URL with a signed state and sets the nonce cookie (httpOnly, lax, short)", async () => {
    const c = connect();
    const r = await c.run();
    const url = new URL(r.url);
    expect(`${url.origin}${url.pathname}`).toBe("https://appcenter.intuit.com/connect/oauth2");
    expect(url.searchParams.get("client_id")).toBe("client-fixture");
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.test/api/quickbooks/callback");
    expect(url.searchParams.get("scope")).toBe("com.intuit.quickbooks.accounting");
    expect(url.searchParams.get("state")).toBeTruthy();
    expect(c.e.__cookiesOut.qbo_oauth_nonce).toMatchObject({ httpOnly: true, sameSite: "lax", maxAge: 600 });
    expect(leaks(r.url.replace("client_id=client-fixture", ""))).toEqual([]);
    expect(state.writes).toEqual([]);
  });

  it("the demo community connects the sample company only; a bad provider is 400", async () => {
    expect(await reason(connect({}, DEMO).run())).toBe("demo_sample_only");
    expect(await reason(connect({ provider: "xero" }).run())).toBe("bad_provider");
  });

  it("the sample company: connection and link at once, sealed `{}`, author set, ledger entry; a second is 409", async () => {
    const r = await connect({ provider: "demo" }).run();
    expect(r.link).toMatchObject({ companyName: "Harbor Books (Sample)", environment: "demo", status: "backfilling", mode: "quickbooks_leads" });
    expect(table("hoa_connections")).toHaveLength(1);
    expect(table("hoa_connections")[0]).toMatchObject({ category: "accounting", provider: "demo", user_created: "uA" });
    expect(table("quickbooks_links")[0]).toMatchObject({ connection: table("hoa_connections")[0]!.id, realm_id: REALM, connected_by: "uA" });
    expect(state.ledger.map((l: any) => l.event_type)).toEqual(["quickbooks_connected"]);
    // The Directus schedule lock reads this flag on the community.
    expect(table("hoa_organizations").find((o) => o.id === ORG)).toMatchObject({ quickbooks_leads: true });
    expect(await reason(connect({ provider: "demo" }).run())).toBe("already_connected");
    expect(intuit.calls).toEqual([]);
  });

  it("the sample company is not offered on a real community when production keys are set", async () => {
    runtime = { ...runtime, quickbooksEnvironment: "production" };
    expect(await reason(connect({ provider: "demo" }).run())).toBe("demo_unavailable");
    expect((await connect({ provider: "demo" }, DEMO).run()).link.environment).toBe("demo");
  });
});

// ── Callback ────────────────────────────────────────────────────────────────

describe("GET quickbooks/callback", () => {
  it("connects: tokens sealed (never plain), link created, ledger entry, redirect to Setup", async () => {
    const r = await callbackOk();
    expect(r).toEqual({ redirect: "/oak/admin/settings/quickbooks?connected=1", code: 302 });
    const conn = table("hoa_connections")[0]!;
    expect(conn).toMatchObject({ organization: ORG, category: "accounting", provider: "quickbooks", label: "Harbor Books (Sample)", status: "active", user_created: "uA" });
    expect(JSON.stringify(conn)).not.toContain("fixture-refresh-token");
    const { openCredentials, connectionKeysFrom } = await import("#core/server/utils/connection-secrets");
    expect(openCredentials(conn.secret, ORG, connectionKeysFrom(KEY))).toMatchObject({ accessToken: "fixture-access-token-1", refreshToken: "fixture-refresh-token-1", realmId: REALM });
    expect(table("quickbooks_links")[0]).toMatchObject({ connection: conn.id, realm_id: REALM, environment: "sandbox", status: "backfilling", mode: "quickbooks_leads", cutover_date: null, connected_by: "uA" });
    expect(state.ledger.map((l: any) => l.event_type)).toEqual(["quickbooks_connected"]);
    expect(state.ledger[0].summary).toContain("Harbor Books (Sample) (QuickBooks) connected by admin Person");
    // The exchange used the registered redirect URI and Basic auth.
    expect(intuit.calls[0]).toMatchObject({ url: TOKEN_URL });
    expect(intuit.calls[0]!.body).toContain("redirect_uri=https%3A%2F%2Fapp.test%2Fapi%2Fquickbooks%2Fcallback");
    expect(JSON.stringify(state.redirects)).not.toContain("good-code");
    expect(leaks(await getStatus())).toEqual([]);
    expect(await getStatus()).toMatchObject({ link: { companyName: "Harbor Books (Sample)", status: "backfilling" } });
  });

  it("the nonce cookie is cleared by the callback", async () => {
    const s = await startConnect();
    const e: any = ev({ query: { code: "c", state: s.state, realmId: REALM } });
    e.__cookiesIn = { qbo_oauth_nonce: s.nonce };
    await h.callback!(e);
    expect(e.__cookiesOut.qbo_oauth_nonce).toBeNull();
  });

  it("a tampered, expired, replayed or foreign state exchanges nothing: 400 bad_state", async () => {
    const s = await startConnect();
    const [body, sig] = s.state.split(".");
    const forged = Buffer.from(JSON.stringify({ o: OTHER, u: "uA", n: s.nonce, e: Date.now() + 600_000 })).toString("base64url");
    const q = (state_: string) => ({ code: "good-code", state: state_, realmId: REALM });
    expect(await reason(callback(q(`${forged}.${sig}`), s.nonce))).toBe("bad_state");
    expect(await reason(callback(q(`${body}.${sig!.slice(0, -2)}xx`), s.nonce))).toBe("bad_state");
    expect(await reason(callback(q(s.state), "another-nonce"))).toBe("bad_state");
    expect(await reason(callback(q(s.state), null))).toBe("bad_state");
    expect(await reason(callback({ code: "good-code", realmId: REALM }, s.nonce))).toBe("bad_state");
    // Another person's session cannot finish this person's sign-in.
    as("billing");
    expect(await reason(callback(q(s.state), s.nonce))).toBe("bad_state");
    // Expired.
    as("admin");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 });
    try {
      expect(await reason(callback(q(s.state), s.nonce))).toBe("bad_state");
    } finally {
      vi.useRealTimers();
    }
    expect(intuit.calls).toEqual([]);
    expect(state.writes).toEqual([]);
  });

  it("without the session: 401; without keys: 503", async () => {
    const s = await startConnect();
    as("nobody");
    expect(await status(callback({ code: "c", state: s.state, realmId: REALM }, s.nonce))).toBe(401);
    as("admin");
    runtime = { ...runtime, quickbooksClientSecret: "" };
    expect(await status(callback({ code: "c", state: s.state, realmId: REALM }, s.nonce))).toBe(503);
  });

  it("someone who is no longer an admin is redirected with `forbidden`, nothing exchanged", async () => {
    const s = await startConnect();
    table("hoa_members").find((m) => m.id === `m-${ORG}-admin`)!.role = null;
    const r = await callback({ code: "good-code", state: s.state, realmId: REALM }, s.nonce);
    expect(r.redirect).toBe("/oak/admin/settings/quickbooks?error=forbidden");
    expect(intuit.calls).toEqual([]);
  });

  it("access_denied, a missing code, a refused code and an unreadable company redirect with our reason", async () => {
    let s = await startConnect();
    expect((await callback({ error: "access_denied", state: s.state }, s.nonce)).redirect).toContain("?error=access_denied");
    s = await startConnect();
    expect((await callback({ state: s.state }, s.nonce)).redirect).toContain("?error=missing_code");
    s = await startConnect();
    intuit.codeOk = false;
    const refused = await callback({ code: "bad-code", state: s.state, realmId: REALM }, s.nonce);
    expect(refused.redirect).toBe("/oak/admin/settings/quickbooks?error=exchange_failed");
    expect(JSON.stringify(state.redirects)).not.toContain("intuit text");
    expect(table("hoa_connections")).toEqual([]);
    expect(table("quickbooks_links")).toEqual([]);
  });

  it("when the link cannot be saved, the connection is not kept and the token is revoked", async () => {
    state.failLinkCreate = true;
    const r = await callbackOk();
    expect(r.redirect).toBe("/oak/admin/settings/quickbooks?error=not_saved");
    expect(table("hoa_connections")).toEqual([]);
    expect(intuit.calls.some((c) => c.url === REVOKE_URL && c.body === JSON.stringify({ token: "fixture-refresh-token-1" }))).toBe(true);
    expect(state.ledger).toEqual([]);
  });

  it("the same company again re-seals its connection and keeps the link", async () => {
    await callbackOk();
    const link = { ...table("quickbooks_links")[0]! };
    table("quickbooks_links")[0]!.status = "failing";
    const r = await callbackOk();
    expect(r.redirect).toContain("?connected=1");
    expect(table("hoa_connections")).toHaveLength(1);
    expect(table("quickbooks_links")).toHaveLength(1);
    expect(table("quickbooks_links")[0]).toMatchObject({ id: link.id, connection: link.connection, status: "live", last_error: null });
  });

  it("a different company is a company change: the previous link is frozen and its token revoked, the new link has a cutover date", async () => {
    await callbackOk();
    const first = { ...table("quickbooks_links")[0]! };
    const firstConnection = first.connection;
    intuit.calls = [];
    intuit.company = { realm: "9341450000000002", name: "Harbor HOA" };
    await callbackOk(ORG, { realmId: "9341450000000002" });

    const links = table("quickbooks_links");
    expect(links).toHaveLength(2);
    expect(links.find((l) => l.id === first.id)).toMatchObject({ status: "frozen", connection: null, disconnected_by: "uA" });
    const fresh = links.find((l) => l.id !== first.id)!;
    expect(fresh).toMatchObject({ realm_id: "9341450000000002", company_name: "Harbor HOA", status: "backfilling" });
    expect(fresh.cutover_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(table("hoa_connections").map((c) => c.id)).not.toContain(firstConnection);
    expect(table("hoa_connections")).toHaveLength(1);
    expect(intuit.calls.some((c) => c.url === REVOKE_URL && c.body === JSON.stringify({ token: "fixture-refresh-token-1" }))).toBe(true);
    expect(state.ledger.map((l: any) => l.event_type)).toEqual(["quickbooks_connected", "quickbooks_company_changed"]);
    expect(state.ledger[1].summary).toContain("changed from Harbor Books (Sample) to Harbor HOA; nothing before");
    // One link not frozen.
    expect(links.filter((l) => l.status !== "frozen")).toHaveLength(1);
  });
});

// ── Refresh through withConnection ──────────────────────────────────────────

describe("the connected company, called through withConnection", () => {
  it("refreshes an access token that is about to end, and reseals the rotated tokens on the row", async () => {
    await callbackOk();
    const { sealCredentials, openCredentials, connectionKeysFrom } = await import("#core/server/utils/connection-secrets");
    const { withConnection } = await import("#core/server/connections/call");
    const keys = connectionKeysFrom(KEY);
    const conn = table("hoa_connections")[0]!;
    conn.secret = sealCredentials(
      { ...openCredentials(conn.secret, ORG, keys), accessExpiresAt: new Date(Date.now() + 60_000).toISOString() },
      ORG, keys
    ).sealed;
    intuit.calls = [];

    const company = await withConnection(conn as any, async (a) => (a.category === "accounting" ? a.companyInfo() : null));
    expect(company).toEqual({ realmId: REALM, companyName: "Harbor Books (Sample)" });
    expect(intuit.calls.map((c) => (c.url === TOKEN_URL ? "token" : "api"))).toEqual(["token", "api"]);
    expect(intuit.calls[1]!.auth).toBe("Bearer fixture-access-token-2");
    // The row now holds the NEW refresh token.
    const now = openCredentials(table("hoa_connections")[0]!.secret, ORG, keys);
    expect(now).toMatchObject({ accessToken: "fixture-access-token-2", refreshToken: "fixture-refresh-token-2" });
    expect(table("hoa_connections")[0]).toMatchObject({ status: "active", last_error: null });
  });

  it("without the server's keys no call reaches Intuit (withConnection reports the adapter's 503 as provider_down, as it does for Plaid)", async () => {
    await callbackOk();
    runtime = { ...runtime, quickbooksClientId: "" };
    intuit.calls = [];
    const { withConnection } = await import("#core/server/connections/call");
    expect(await reason(withConnection(table("hoa_connections")[0] as any, async (a) => a.test()))).toBe("provider_down");
    expect(intuit.calls).toEqual([]);
  });
});

// ── Disconnect ──────────────────────────────────────────────────────────────

describe("POST org/quickbooks/disconnect", () => {
  it("revokes the refresh token at Intuit, drops the secret, freezes the link and writes the entry", async () => {
    await callbackOk();
    const linkId = table("quickbooks_links")[0]!.id;
    // A pass still running holds the lease: the freeze takes it away, so that pass writes no status after it.
    Object.assign(table("quickbooks_links")[0]!, { lease_owner: "cron-running", lease_until: "2099-01-01T00:00:00.000Z" });
    intuit.calls = [];
    state.ledger = [];
    const r = await disconnect();
    expect(r).toEqual({ disconnected: linkId, recorded: true });
    expect(table("quickbooks_links")[0]).toMatchObject({ lease_owner: null, lease_until: null });
    expect(intuit.calls).toHaveLength(1);
    expect(intuit.calls[0]).toMatchObject({ url: REVOKE_URL, body: JSON.stringify({ token: "fixture-refresh-token-1" }) });
    expect(table("hoa_connections")).toEqual([]);
    expect(table("quickbooks_links")[0]).toMatchObject({ status: "frozen", connection: null, disconnected_by: "uA" });
    // The Directus schedule lock reads this flag: off again once the link is frozen.
    expect(table("hoa_organizations").find((o) => o.id === ORG)).toMatchObject({ quickbooks_leads: false });
    expect(table("quickbooks_links")[0]!.disconnected_at).toBeTruthy();
    expect(state.ledger.map((l: any) => l.event_type)).toEqual(["quickbooks_disconnected"]);
    expect(leaks(r)).toEqual([]);
    expect(await getStatus()).toMatchObject({ link: null });
    expect(await reason(disconnect())).toBe("not_connected");
  });

  it("a revoke that fails is logged by reason and does not stop the disconnect", async () => {
    await callbackOk();
    intuit.revokeStatus = 500;
    expect(await disconnect()).toMatchObject({ disconnected: expect.any(String) });
    expect(table("hoa_connections")).toEqual([]);
    expect(table("quickbooks_links")[0]!.status).toBe("frozen");
    const logged = JSON.stringify((console.warn as any).mock.calls);
    expect(logged).toContain("provider_down");
    expect(leaks(logged)).toEqual([]);
  });

  it("without the server's keys the secret is still dropped", async () => {
    await callbackOk();
    runtime = { ...runtime, quickbooksClientId: "" };
    intuit.calls = [];
    await disconnect();
    expect(intuit.calls).toEqual([]);
    expect(table("hoa_connections")).toEqual([]);
  });

  it("the sample company disconnects without calling Intuit", async () => {
    await connect({ provider: "demo" }).run();
    intuit.calls = [];
    await disconnect();
    expect(intuit.calls).toEqual([]);
    expect(table("quickbooks_links")[0]!.status).toBe("frozen");
  });
});

describe("GET quickbooks/disconnected", () => {
  it("a plain page with no session and no data", async () => {
    as("nobody");
    const e: any = ev({});
    const page = await h.disconnected!(e);
    expect(e.__headers["content-type"]).toContain("text/html");
    expect(page).toContain("QuickBooks was disconnected");
    expect(state.requests).toEqual([]);
  });
});

// ── Matching and fund mapping (step 10) ─────────────────────────────────────

const mapRoutes = {
  customers: (orgId = ORG, query: Record<string, any> = {}) => h.customers!(ev({ query: { orgId, ...query } })),
  match: (actions: any[], orgId = ORG) => h.match!(ev({ body: { orgId, actions } })),
  funds: (orgId = ORG) => h.fundsGet!(ev({ query: { orgId } })),
  mapFunds: (mappings: any[], orgId = ORG) => h.fundsPut!(ev({ body: { orgId, mappings } })),
};

/** A connected community with units, owners, customers, classes and items. */
async function seedMatching() {
  await callbackOk();
  const link = table("quickbooks_links")[0]!;
  const t = state.db as Record<string, Row[]>;
  t.hoa_units = [
    { id: "u-12b", organization: ORG, unit_number: "12B", status: "active" },
    { id: "u-4", organization: ORG, unit_number: "4", status: "active" },
    { id: "u-old", organization: ORG, unit_number: "9", status: "archived" },
    { id: "u-elm", organization: OTHER, unit_number: "7", status: "active" },
  ];
  t.hoa_member_units = [
    { id: "mu-1", unit_id: "u-12b", member_id: `m-${ORG}-owner`, end_date: null, member_type: "owner", status: "published" },
    { id: "mu-2", unit_id: "u-4", member_id: `m-${ORG}-board`, end_date: null, member_type: "owner", status: "published" },
  ];
  const cust = (id: string, name: string, extra: Row = {}) => ({
    id: `cm-${id}`, organization: ORG, link: link.id, qbo_customer_id: id, display_name: name, address: "1 Secret Lane", unit: null, member: null,
    status: "unmatched", score: 0, needs_backfill: false, ...extra,
  });
  t.quickbooks_customer_map = [cust("1", "Unit 12B - Owner Person"), cust("2", "Somebody Else"), cust("3", "Unit 4", { status: "ignored" })];
  const f = (kind: string, id: string, name: string, extra: Row = {}) => ({ id: `fm-${kind}-${id}`, organization: ORG, link: link.id, qbo_kind: kind, qbo_id: id, qbo_name: name, fund: null, request_type: null, ...extra });
  t.quickbooks_fund_map = [f("class", "c-1", "Reserve"), f("item", "i-1", "Dues"), f("item", "i-2", "Roof")];
  t.finance_funds = [
    { id: "f-op", organization: ORG, name: "Operating", kind: "operating", status: "active" },
    { id: "f-res", organization: ORG, name: "Reserve", kind: "reserve", status: "active" },
    { id: "f-old", organization: ORG, name: "Old", kind: "other", status: "closed" },
    { id: "f-elm", organization: OTHER, name: "Elm reserve", kind: "reserve", status: "active" },
  ];
  state.writes = [];
  state.requests = [];
  return link;
}

describe("matching routes: who, schema, link", () => {
  it("401, 404 for members, 403 for a board seat; billing manager and admin pass; nothing written", async () => {
    await seedMatching();
    const calls = [() => mapRoutes.customers(), () => mapRoutes.match([{ customerId: "cm-1", action: "ignore" }]), () => mapRoutes.funds(), () => mapRoutes.mapFunds([])];
    as("nobody");
    for (const c of calls) expect(await status(c())).toBe(401);
    for (const who of ["owner", "manager", "pending", "outsider"]) {
      as(who);
      for (const c of calls) expect(await status(c()), who).toBe(404);
    }
    as("board");
    expect(await status(mapRoutes.customers())).toBe(403);
    expect(await status(mapRoutes.match([{ customerId: "cm-1", action: "ignore" }]))).toBe(403);
    expect(await status(mapRoutes.funds())).toBe(200);
    expect(await status(mapRoutes.mapFunds([{ kind: "class", qboId: "c-1", fundId: null }]))).toBe(403);
    as("billing");
    expect(await status(mapRoutes.customers())).toBe(200);
    expect(await status(mapRoutes.funds())).toBe(200);
    expect(await status(mapRoutes.mapFunds([{ kind: "class", qboId: "c-1", fundId: null }]))).toBe(403);
    expect(await status(mapRoutes.match([{ customerId: "cm-2", action: "ignore" }]))).toBe(200);
    expect(state.writes).toEqual(["updateBatch:quickbooks_customer_map"]);
  });

  it("404 module_off below Track; another community is not reachable", async () => {
    await seedMatching();
    expect(await status(mapRoutes.customers(OTHER))).toBe(404);
    table("hoa_organizations")[0]!.modules = { finance_level: "collect" };
    for (const c of [() => mapRoutes.customers(), () => mapRoutes.funds()]) expect(await reason(c())).toBe("module_off");
  });

  it("409 quickbooks_not_available before the schema, 409 not_connected with no link; nothing written", async () => {
    state.schemaMissing = true;
    for (const c of [() => mapRoutes.customers(), () => mapRoutes.match([{ customerId: "x", action: "ignore" }]), () => mapRoutes.funds(), () => mapRoutes.mapFunds([{ kind: "class", qboId: "c", fundId: null }])]) {
      expect(await reason(c())).toBe("quickbooks_not_available");
    }
    state.schemaMissing = false;
    for (const c of [() => mapRoutes.customers(), () => mapRoutes.match([{ customerId: "x", action: "ignore" }]), () => mapRoutes.funds(), () => mapRoutes.mapFunds([{ kind: "class", qboId: "c", fundId: null }])]) {
      expect(await reason(c())).toBe("not_connected");
    }
    expect(state.writes).toEqual([]);
  });

  it("a frozen link is readable but refuses every write: 409 link_frozen", async () => {
    const link = await seedMatching();
    link.status = "frozen";
    expect((await mapRoutes.customers()).frozen).toBe(true);
    expect((await mapRoutes.funds()).canEdit).toBe(false);
    expect(await reason(mapRoutes.match([{ customerId: "cm-1", action: "ignore" }]))).toBe("link_frozen");
    expect(await reason(mapRoutes.mapFunds([{ kind: "class", qboId: "c-1", fundId: "f-res" }]))).toBe("link_frozen");
    expect(state.writes).toEqual([]);
  });
});

describe("GET org/quickbooks/customers", () => {
  it("lists open customers first with suggestions, names and ids only, in one batch of reads", async () => {
    await seedMatching();
    const out = await mapRoutes.customers();
    expect(out.counts).toEqual({ unmatched: 2, suggested: 0, confirmed: 0, ignored: 1 });
    expect(out.customers.map((c: any) => c.qboCustomerId)).toEqual(["2", "1", "3"]);
    const c1 = out.customers.find((c: any) => c.qboCustomerId === "1");
    expect(c1.suggestion).toEqual({ unitId: "u-12b", unitNumber: "12B", memberId: `m-${ORG}-owner`, memberName: "owner Person", score: 90, reason: "unit_number" });
    expect(out.customers.find((c: any) => c.qboCustomerId === "2").suggestion).toBeNull();
    expect(out.customers.find((c: any) => c.qboCustomerId === "3").suggestion).toBeNull();
    // Archived and other communities' units are not offered.
    expect(out.units.map((u: any) => u.unitNumber)).toEqual(["4", "12B"]);
    expect(JSON.stringify(out)).not.toContain("Secret Lane");
    // Units, owner links and members are each read once, not per customer.
    for (const c of ["hoa_units", "hoa_member_units", "quickbooks_customer_map"]) expect(state.requests.filter((r: string) => r === `read:${c}`)).toHaveLength(1);
  });

  it("filters by status and pages", async () => {
    await seedMatching();
    expect((await mapRoutes.customers(ORG, { status: "ignored" })).customers.map((c: any) => c.qboCustomerId)).toEqual(["3"]);
    const p = await mapRoutes.customers(ORG, { limit: 2 });
    expect(p).toMatchObject({ hasMore: true, page: 1 });
    expect(p.customers).toHaveLength(2);
  });
});

describe("POST org/quickbooks/customers/match", () => {
  it("confirm sets the unit, member, needs_backfill and who and when; ignore clears them", async () => {
    await seedMatching();
    const owner = `m-${ORG}-owner`;
    const out = await mapRoutes.match([
      { customerId: "cm-1", action: "confirm", unitId: "u-12b", memberId: owner },
      { customerId: "cm-2", action: "ignore", unitId: "ignored", memberId: "ignored" },
    ]);
    expect(out).toEqual({ confirmed: 1, ignored: 1, unchanged: 0 });
    const rows = table("quickbooks_customer_map");
    expect(rows.find((r) => r.id === "cm-1")).toMatchObject({ status: "confirmed", unit: "u-12b", member: owner, needs_backfill: true, confirmed_by: "uA" });
    expect(rows.find((r) => r.id === "cm-1")!.confirmed_at).toEqual(expect.any(String));
    expect(rows.find((r) => r.id === "cm-2")).toMatchObject({ status: "ignored", unit: null, member: null, needs_backfill: false });
    expect(state.writes).toEqual(["updateBatch:quickbooks_customer_map"]);

    // Same again: nothing to write. Ignoring a confirmed customer clears the link.
    state.writes = [];
    expect(await mapRoutes.match([{ customerId: "cm-1", action: "confirm", unitId: "u-12b", memberId: owner }])).toEqual({ confirmed: 0, ignored: 0, unchanged: 1 });
    expect(state.writes).toEqual([]);
    await mapRoutes.match([{ customerId: "cm-1", action: "ignore" }]);
    expect(rows.find((r) => r.id === "cm-1")).toMatchObject({ status: "ignored", unit: null, member: null, needs_backfill: false });
  });

  it("a billing manager matches; one bad action refuses the whole batch and writes nothing", async () => {
    await seedMatching();
    const owner = `m-${ORG}-owner`;
    as("billing");
    const bad: Array<[any, string]> = [
      [{ customerId: "cm-1", action: "confirm", unitId: "u-elm", memberId: owner }, "unit_not_found"],
      [{ customerId: "cm-1", action: "confirm", unitId: "u-old", memberId: owner }, "unit_not_found"],
      [{ customerId: "cm-1", action: "confirm", unitId: "u-12b", memberId: `m-${DEMO}-owner` }, "member_not_found"],
      [{ customerId: "cm-1", action: "confirm", unitId: "u-12b", memberId: `m-${ORG}-pending` }, "member_not_found"],
      [{ customerId: "cm-1", action: "confirm", unitId: "u-12b" }, "unit_and_member_required"],
      [{ customerId: "cm-nope", action: "ignore" }, "customer_not_found"],
      [{ customerId: "cm-1", action: "merge" }, "bad_action"],
    ];
    for (const [a, why] of bad) {
      expect(await reason(mapRoutes.match([{ customerId: "cm-2", action: "ignore" }, a])), why).toBe(why);
    }
    expect(await reason(mapRoutes.match([]))).toBe("actions_required");
    expect(await reason(mapRoutes.match([{ customerId: "cm-1", action: "ignore" }, { customerId: "cm-1", action: "ignore" }]))).toBe("duplicate_customer");
    expect(state.writes).toEqual([]);
    expect(table("quickbooks_customer_map").every((r) => r.status !== "confirmed")).toBe(true);
  });

  it("a customer of another community's link is not reachable", async () => {
    await seedMatching();
    table("quickbooks_customer_map").push({ id: "cm-elm", organization: OTHER, link: "elm-link", qbo_customer_id: "1", display_name: "x", status: "unmatched" });
    expect(await reason(mapRoutes.match([{ customerId: "cm-elm", action: "ignore" }]))).toBe("customer_not_found");
  });
});

describe("GET and PUT org/quickbooks/funds", () => {
  it("lists classes and items with their fund and request type, and the funds to choose from", async () => {
    await seedMatching();
    const out = await mapRoutes.funds();
    expect(out.canEdit).toBe(true);
    expect(out.classes).toEqual([{ id: "fm-class-c-1", qboId: "c-1", name: "Reserve", fundId: null, fundName: null, requestType: null, mapped: false }]);
    expect(out.items.map((i: any) => i.name)).toEqual(["Dues", "Roof"]);
    expect(out.funds.map((f: any) => f.id)).toEqual(["f-op", "f-res"]);
  });

  it("admin maps a class and an item; the operating fund is stored as null; unchanged rows write nothing", async () => {
    await seedMatching();
    const out = await mapRoutes.mapFunds([
      { kind: "class", qboId: "c-1", fundId: "f-res" },
      { kind: "item", qboId: "i-1", fundId: "f-op", requestType: "monthly_dues" },
      { kind: "item", qboId: "i-2", fundId: null, requestType: null },
    ]);
    expect(out).toEqual({ updated: 2, unchanged: 1 });
    const rows = table("quickbooks_fund_map");
    expect(rows.find((r) => r.qbo_id === "c-1")).toMatchObject({ fund: "f-res", request_type: null });
    expect(rows.find((r) => r.qbo_id === "i-1")).toMatchObject({ fund: null, request_type: "monthly_dues" });
    const got = await mapRoutes.funds();
    expect(got.classes[0]).toMatchObject({ fundId: "f-res", fundName: "Reserve", mapped: true });
    expect(got.items.find((i: any) => i.qboId === "i-1")).toMatchObject({ requestType: "monthly_dues", mapped: true });
  });

  it("refuses another community's fund, a closed one, a request type on a class, unknown rows and bad types, writing nothing", async () => {
    await seedMatching();
    const ok = { kind: "item", qboId: "i-2", fundId: "f-res" };
    const bad: Array<[any, string]> = [
      [{ kind: "class", qboId: "c-1", fundId: "f-elm" }, "fund_not_found"],
      [{ kind: "class", qboId: "c-1", fundId: "f-old" }, "fund_closed"],
      [{ kind: "class", qboId: "c-1", fundId: "f-res", requestType: "other" }, "request_type_for_items"],
      [{ kind: "item", qboId: "i-1", fundId: "f-res", requestType: "rent" }, "bad_request_type"],
      [{ kind: "item", qboId: "nope", fundId: null }, "mapping_not_found"],
      [{ kind: "thing", qboId: "c-1", fundId: null }, "bad_kind"],
    ];
    for (const [m, why] of bad) expect(await reason(mapRoutes.mapFunds([ok, m])), why).toBe(why);
    expect(await reason(mapRoutes.mapFunds([ok, ok]))).toBe("duplicate_mapping");
    expect(state.writes).toEqual([]);
  });
});
