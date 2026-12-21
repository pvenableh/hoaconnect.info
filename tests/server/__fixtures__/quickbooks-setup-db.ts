/**
 * The harness for the QuickBooks writing routes (docs/spec-quickbooks-push.md
 * §7, §8): the same in-memory Directus and stubbed Intuit as
 * tests/server/quickbooks-routes.test.ts, with `QUICKBOOKS_PUSH=1` collections.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { vi } from "vitest";
import { readSpec } from "./ideas-db";

const ROUTES: Record<string, string> = {
  connect: "org/quickbooks/connect.post",
  disconnect: "org/quickbooks/disconnect.post",
  status: "org/quickbooks/index.get",
  callback: "quickbooks/callback.get",
  confirm: "org/quickbooks/confirm.post",
  cancel: "org/quickbooks/cancel.post",
  choices: "org/quickbooks/choices.post",
  push: "org/quickbooks/push.post",
  accountsGet: "org/quickbooks/accounts.get",
  accountsPut: "org/quickbooks/accounts.put",
  outbox: "org/quickbooks/outbox.get",
  retry: "org/quickbooks/outbox/[id]/retry.post",
  holds: "org/quickbooks/holds.get",
  settle: "org/quickbooks/holds/[id]/settle.post",
  addCustomers: "org/quickbooks/customers/create.post",
};

const fixture = (name: string): any => JSON.parse(readFileSync(resolve(__dirname, "../../fixtures/quickbooks", `${name}.json`), "utf8"));

export const ORG = "org-1";
export const DEMO = "org-demo";
export const OTHER = "org-2";
export const KEY = randomBytes(32).toString("base64");
export const REALM = "9341450000000001";

export const WHO = {
  admin: { userId: "uA", role: "role-admin", term: false },
  board: { userId: "uB", role: null, term: true },
  connector: { userId: "uC", role: "role-pm", term: false, grants: { quickbooks: true } },
  billing: { userId: "uM", role: "role-pm", term: false, grants: { billing: true } },
  manager: { userId: "uN", role: "role-pm", term: false, grants: { projects: true } },
  owner: { userId: "uO", role: null, term: false },
  pending: { userId: "uP", role: null, term: false, status: "pending" },
  outsider: { userId: "uX", role: null, term: false, none: true },
} as Record<string, any>;

type Row = Record<string, any>;
export const state: any = { who: "admin", db: {}, ledger: [], requests: [], schemaMissing: false, writes: [], redirects: [] };
let counter = 100;
export let runtime: Record<string, unknown>;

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
    quickbooks_outbox: [],
    quickbooks_holds: [],
    quickbooks_account_map: [],
    payment_transactions: [],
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
    case "createMany":
      return (op.data ?? op.items).map((data: Row) => request({ cmd: "create", collection: c, data }));
    case "update": {
      const row = table.find((r) => r.id === op.id);
      if (!row) return null;
      Object.assign(row, op.data);
      state.writes.push(`update:${c}`);
      return { ...row };
    }
    case "updateMany": {
      const hit = Array.isArray(op.ids) ? table.filter((r) => op.ids.includes(r.id)) : readSpec(db, { collection: c, filter: op.ids.filter, fields: ["id"], limit: -1 }).map((h: Row) => table.find((r) => r.id === h.id)!);
      for (const r of hit) Object.assign(r, op.data);
      if (hit.length) state.writes.push(`update:${c}`);
      return hit.map((r) => ({ id: r.id }));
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
export const intuit: { calls: Array<{ url: string; body: string | null; auth: string | null }>; codeOk: boolean; revokeStatus: number; company: { realm: string; name: string } } = {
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
export const h: Record<string, Handler> = {};

export async function install(): Promise<void> {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage ?? o.message ?? "error"), o));
  vi.stubGlobal("getQuery", (e: any) => e.__query);
  vi.stubGlobal("getRouterParam", (e: any, n: string) => e.context?.params?.[n]);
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
  for (const [name, path] of Object.entries(ROUTES)) h[name] = await load(`#core/server/api/${path}`);
}

export async function reset(): Promise<void> {
  (await import("#core/server/connections/quickbooks")).resetRealmLimiters();
  (await import("#core/server/utils/quickbooks")).resetAccountingLeadCache();
  Object.assign(state, { who: "admin", db: seed(), ledger: [], requests: [], writes: [], redirects: [], schemaMissing: false, failLinkCreate: false });
  intuit.calls = [];
  intuit.codeOk = true;
  intuit.revokeStatus = 200;
  intuit.company = { realm: REALM, name: "Harbor Books (Sample)" };
  runtime = {
    connectionsSecretKey: KEY,
    quickbooksClientId: "client-fixture",
    quickbooksClientSecret: "secret-fixture",
    quickbooksEnvironment: "sandbox",
    quickbooksRedirectUri: "https://app.test/api/quickbooks/callback",
  };
  vi.stubGlobal("fetch", fakeFetch);
}

export const call = (name: string, body?: unknown, query: Row = {}, params: Row = {}) =>
  h[name]!({ __body: body, __query: query, context: { params } });

/** The whole sign-in: connect, then Intuit's redirect with the state and its cookie. */
export async function signIn(orgId: string, realm = REALM): Promise<string> {
  const event: any = { __body: { orgId, provider: "quickbooks" }, __query: {} };
  const { url } = await h.connect!(event);
  const signed = new URL(url).searchParams.get("state")!;
  const cookies = Object.fromEntries(Object.entries(event.__cookiesOut ?? {}).map(([n, c]: [string, any]) => [n, c.value]));
  const back: any = await h.callback!({ __query: { state: signed, code: "code-1", realmId: realm }, __cookiesIn: cookies });
  return back.redirect as string;
}

export const link = (orgId = ORG): Row => state.db.quickbooks_links.find((l: Row) => l.organization === orgId && l.status !== "frozen");
