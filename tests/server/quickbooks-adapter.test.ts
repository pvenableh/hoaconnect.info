/**
 * The QuickBooks adapter (docs/spec-quickbooks.md §5, §7; plan §12 R2): a
 * refresh before the access token ends and once on a 401, the rotated tokens
 * saved BEFORE the new access token is used, `invalid_grant` as provider_auth,
 * 429 and the realm limiter as RateLimited, the 10 s abort, paging and CDC
 * against the fixtures. `fetch` is a stub serving the fixtures: no network, and
 * any call the test did not expect fails.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QBO_API_BASES, RateLimited, quickbooksAdapter } from "#core/server/connections/quickbooks";
import { ProviderFailure, failureReasonOf } from "#core/server/connections/call";
import { QBO_REVOKE_URL, QBO_TOKEN_URL, quickbooksConfigOf, revokeToken } from "#core/server/quickbooks/oauth";

vi.mock("@directus/sdk", () => ({ updateItem: () => ({}), readItems: () => ({}) }));

const fixture = (name: string): any => JSON.parse(readFileSync(resolve(__dirname, "../fixtures/quickbooks", `${name}.json`), "utf8"));
const REALM = "9341450000000001";
const config = quickbooksConfigOf({
  quickbooksClientId: "client-fixture",
  quickbooksClientSecret: "secret-fixture-do-not-log",
  quickbooksEnvironment: "sandbox",
  quickbooksRedirectUri: "https://app.test/api/quickbooks/callback",
})!;

const NOW = new Date("2026-12-05T12:00:00.000Z");
const iso = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const creds = (accessInMs: number) => ({
  accessToken: "fixture-access-token-0",
  refreshToken: "fixture-refresh-token-0",
  accessExpiresAt: iso(accessInMs),
  refreshExpiresAt: iso(90 * 86_400_000),
  realmId: REALM,
});

interface Call { url: string; auth: string | null; body: string | null }
const state: { calls: Call[]; log: string[]; tokenStatus: number; tokenBody: any; apiStatuses: number[]; hang: boolean } = {
  calls: [], log: [], tokenStatus: 200, tokenBody: null, apiStatuses: [], hang: false,
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  state.calls.push({ url: u, auth: new Headers(init?.headers).get("authorization"), body: init?.body ? String(init.body) : null });
  if (state.hang) {
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
  }
  if (u === QBO_TOKEN_URL) {
    state.log.push("token");
    return json(state.tokenBody ?? fixture("token-refresh"), state.tokenStatus);
  }
  if (u === QBO_REVOKE_URL) {
    state.log.push("revoke");
    return new Response("", { status: 200 });
  }
  if (!u.startsWith(`${QBO_API_BASES.sandbox}/v3/company/${REALM}/`)) throw new Error(`unexpected URL ${u}`);
  state.log.push("api");
  const status = state.apiStatuses.shift() ?? 200;
  if (status !== 200) return json({ Fault: { Error: [{ Message: "provider text that must not leak" }] } }, status);
  const path = new URL(u).pathname.split("/").pop();
  const q = new URL(u).searchParams.get("query") ?? "";
  if (path === REALM) return json(fixture("company-info"));
  if (path === "cdc") return json(fixture("cdc"));
  if (path === "query") {
    if (/count\(\*\)/.test(q)) return json({ QueryResponse: { totalCount: 3 } });
    const entity = /from (\w+)/.exec(q)![1]!;
    const fx = fixture({ Customer: "customers", Invoice: "invoices", Class: "classes", Item: "items", Payment: "payments", CreditMemo: "credit-memos" }[entity]!);
    return json(fx);
  }
  throw new Error(`unexpected path ${path}`);
}) as unknown as typeof fetch;

let saved: Array<Record<string, string>>;
let failSave = false;
const make = (accessInMs: number, extra: Partial<Parameters<typeof quickbooksAdapter>[1]> = {}) =>
  quickbooksAdapter(creds(accessInMs), {
    config,
    fetch: fakeFetch,
    now: () => NOW,
    limiter: { take: () => ({ ok: true }) },
    saveCredentials: async (next) => {
      state.log.push("save");
      if (failSave) throw new Error("directus down");
      saved.push({ ...next });
    },
    ...extra,
  });

beforeEach(() => {
  state.calls = []; state.log = []; state.tokenStatus = 200; state.tokenBody = null; state.apiStatuses = []; state.hang = false;
  saved = []; failSave = false;
});

const reason = (p: Promise<unknown>) => p.then(() => null, (e) => (e instanceof RateLimited ? "rate_limited" : failureReasonOf(e)));

describe("tokens", () => {
  it("a fresh access token is used as it is: no refresh, no save", async () => {
    await make(30 * 60_000).companyInfo();
    expect(state.log).toEqual(["api"]);
    expect(state.calls[0]!.auth).toBe("Bearer fixture-access-token-0");
    expect(saved).toEqual([]);
  });

  it("refreshes within five minutes of the end, and saves the rotated tokens BEFORE using the new access token", async () => {
    await make(2 * 60_000).companyInfo();
    expect(state.log).toEqual(["token", "save", "api"]);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ accessToken: "fixture-access-token-2", refreshToken: "fixture-refresh-token-2", realmId: REALM });
    expect(state.calls[0]!.body).toContain("grant_type=refresh_token");
    expect(state.calls[0]!.body).toContain("refresh_token=fixture-refresh-token-0");
    expect(state.calls[0]!.auth).toBe(`Basic ${Buffer.from("client-fixture:secret-fixture-do-not-log").toString("base64")}`);
    expect(state.calls[1]!.auth).toBe("Bearer fixture-access-token-2");
  });

  it("an expired access token refreshes too; the next call in the same adapter does not", async () => {
    const a = make(-1000);
    await a.companyInfo();
    await a.companyInfo();
    expect(state.log).toEqual(["token", "save", "api", "api"]);
  });

  it("a save that fails stops the call: the new access token is never used", async () => {
    failSave = true;
    expect(await reason(make(0).companyInfo())).toBe("provider_down");
    expect(state.log).toEqual(["token", "save"]);
  });

  it("a refresh answer without a refresh token is refused and nothing is saved", async () => {
    state.tokenBody = { access_token: "x", expires_in: 3600 };
    expect(await reason(make(0).companyInfo())).toBe("provider_down");
    expect(saved).toEqual([]);
    expect(state.log).toEqual(["token"]);
  });

  it("a 401 refreshes once and retries once; a second 401 is provider_auth", async () => {
    state.apiStatuses = [401];
    await make(30 * 60_000).companyInfo();
    expect(state.log).toEqual(["api", "token", "save", "api"]);
    expect(state.calls[2]!.auth).toBe("Bearer fixture-access-token-2");

    state.log = []; saved = []; state.apiStatuses = [401, 401];
    expect(await reason(make(30 * 60_000).companyInfo())).toBe("provider_auth");
    expect(state.log).toEqual(["api", "token", "save", "api"]);
  });

  it("invalid_grant on refresh is provider_auth; an expired refresh token never calls Intuit", async () => {
    state.tokenStatus = 400;
    state.tokenBody = { error: "invalid_grant", error_description: "text that must not leak" };
    expect(await reason(make(0).companyInfo())).toBe("provider_auth");
    expect(saved).toEqual([]);

    state.log = [];
    const spent = quickbooksAdapter({ ...creds(0), refreshExpiresAt: iso(-1000) }, { config, fetch: fakeFetch, now: () => NOW, saveCredentials: async () => {} });
    expect(await reason(spent.companyInfo())).toBe("provider_auth");
    expect(state.log).toEqual([]);
  });

  it("a secret without tokens is provider_auth", () => {
    expect(() => quickbooksAdapter({}, { config, saveCredentials: async () => {} })).toThrow(ProviderFailure);
  });
});

describe("limits and failures", () => {
  it("a 429 is RateLimited with Intuit's 60 seconds, or its Retry-After", async () => {
    state.apiStatuses = [429];
    const err = await make(30 * 60_000).companyInfo().catch((e) => e);
    expect(err).toBeInstanceOf(RateLimited);
    expect(err.waitMs).toBe(60_000);
  });

  it("the realm limiter refuses before any fetch", async () => {
    const err = await make(30 * 60_000, { limiter: { take: () => ({ ok: false, waitMs: 750 }) } }).companyInfo().catch((e) => e);
    expect(err).toBeInstanceOf(RateLimited);
    expect(err.waitMs).toBe(750);
    expect(state.calls).toEqual([]);
  });

  it("403 is provider_auth, 5xx is provider_down, and Intuit's text is nowhere in the error", async () => {
    state.apiStatuses = [403];
    const a = await make(30 * 60_000).companyInfo().catch((e) => e);
    expect(failureReasonOf(a)).toBe("provider_auth");
    state.apiStatuses = [503];
    const b = await make(30 * 60_000).companyInfo().catch((e) => e);
    expect(failureReasonOf(b)).toBe("provider_down");
    for (const e of [a, b]) expect(JSON.stringify([e.message, e.name, e.reason])).not.toContain("must not leak");
  });

  it("aborts a fetch that never answers at the timeout: provider_timeout", async () => {
    state.hang = true;
    expect(await reason(make(30 * 60_000, { timeoutMs: 20 }).companyInfo())).toBe("provider_timeout");
  });

  it("the call's own signal aborts it too", async () => {
    state.hang = true;
    const c = new AbortController();
    const p = make(30 * 60_000, { signal: c.signal }).companyInfo();
    c.abort();
    expect(await reason(p)).toBe("provider_timeout");
  });

  it("test() reports ok, auth and down in our words", async () => {
    expect(await make(30 * 60_000).test()).toEqual({ ok: true });
    state.apiStatuses = [403];
    const auth = await make(30 * 60_000).test();
    expect(auth).toMatchObject({ ok: false, reason: "provider_auth" });
    state.apiStatuses = [500];
    expect(await make(30 * 60_000).test()).toMatchObject({ ok: false, reason: "provider_down" });
  });

  it("revoke posts the refresh token to Intuit's revoke endpoint", async () => {
    await revokeToken("fixture-refresh-token-0", { config, fetch: fakeFetch });
    expect(state.log).toEqual(["revoke"]);
    expect(JSON.parse(state.calls[0]!.body!)).toEqual({ token: "fixture-refresh-token-0" });
  });
});

describe("reads", () => {
  it("companyInfo is the realm and its name", async () => {
    expect(await make(30 * 60_000).companyInfo()).toEqual({ realmId: REALM, companyName: "Harbor Books (Sample)" });
    expect(state.calls[0]!.url).toContain("minorversion=");
  });

  it("query pages with startposition and maxresults, and counts on the first page", async () => {
    const a = make(30 * 60_000);
    const page = await a.query("Customer", { where: null, startPosition: 1, maxResults: 1000 });
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.total).toBe(3);
    const sent = decodeURIComponent(new URL(state.calls[0]!.url).searchParams.get("query")!);
    expect(sent).toBe("select * from Customer order by Id startposition 1 maxresults 1000");
    state.calls = [];
    const next = await a.query("Invoice", { where: "TxnDate >= '2026-01-01'", startPosition: 1001, maxResults: 1000 });
    expect(state.calls).toHaveLength(1);
    expect(decodeURIComponent(new URL(state.calls[0]!.url).searchParams.get("query")!)).toContain("where TxnDate >= '2026-01-01' order by Id startposition 1001");
    expect(next.total).toBe(1000 + next.items.length);
  });

  it("changedSince reads CDC: changed objects and deletions as ids, every asked entity present", async () => {
    const r = await make(30 * 60_000).changedSince(["Invoice", "Payment"], "2026-12-01T00:00:00.000Z");
    expect(r.Payment).toEqual([]);
    expect(r.Invoice).toEqual([expect.objectContaining({ Id: "inv-2" }), { id: "inv-4", deleted: true }]);
    const url = new URL(state.calls[0]!.url);
    expect(url.pathname.endsWith("/cdc")).toBe(true);
    expect(url.searchParams.get("entities")).toBe("Invoice,Payment");
    expect(url.searchParams.get("changedSince")).toBe("2026-12-01T00:00:00.000Z");
  });

  it("has no write method", () => {
    const a = make(30 * 60_000) as any;
    expect(a.push).toBeUndefined();
    expect(Object.keys(a).sort()).toEqual(["category", "changedSince", "companyInfo", "provider", "query", "test"]);
  });
});
