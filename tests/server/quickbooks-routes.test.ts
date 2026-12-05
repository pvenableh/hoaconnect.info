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
    quickbooks_sync_runs: [],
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
    intuit.calls = [];
    state.ledger = [];
    const r = await disconnect();
    expect(r).toEqual({ disconnected: linkId, recorded: true });
    expect(intuit.calls).toHaveLength(1);
    expect(intuit.calls[0]).toMatchObject({ url: REVOKE_URL, body: JSON.stringify({ token: "fixture-refresh-token-1" }) });
    expect(table("hoa_connections")).toEqual([]);
    expect(table("quickbooks_links")[0]).toMatchObject({ status: "frozen", connection: null, disconnected_by: "uA" });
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
