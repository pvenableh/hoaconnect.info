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
import { OutcomeUnknown, PushRefused, QBO_API_BASES, RateLimited, quickbooksAdapter } from "#core/server/connections/quickbooks";
import { demoAccountingAdapter } from "#core/server/connections/demo";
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

});

describe("writing", () => {
  const invoice = { entity: "Invoice", customerId: "58", day: "2026-12-01", due: "2026-12-15", docNumber: "HC-0123456789ab", lines: [{ itemId: "5", cents: 35000, description: "Dues" }], note: "HOA Connect hc:x" } as const;
  const writer = (fetchImpl: typeof fetch = fakeFetch) => make(30 * 60_000, { fetch: fetchImpl, timeoutMs: 20 }).push!;
  const answering = (status: number, body: unknown) => (async (url: string | URL, init?: RequestInit) => {
    state.calls.push({ url: String(url), auth: null, body: init?.body ? String(init.body) : null });
    return json(body, status);
  }) as unknown as typeof fetch;
  const fault = (code: string, message = "No") => ({ Fault: { Error: [{ code, Message: message, Detail: "<b>detail</b>" }] } });

  it("posts the record with its requestid and answers id and SyncToken", async () => {
    const made = await writer(answering(200, fixture("write-invoice"))).write(invoice, { requestId: "req-1" });
    expect(made).toEqual({ id: "145", syncToken: "0" });
    const url = new URL(state.calls[0]!.url);
    expect(url.pathname.endsWith("/invoice")).toBe(true);
    expect(url.searchParams.get("requestid")).toBe("req-1");
    const body = JSON.parse(state.calls[0]!.body!);
    expect(body).toMatchObject({ CustomerRef: { value: "58" }, DocNumber: "HC-0123456789ab", EmailStatus: "NotSet" });
  });

  it("an update sends the id and token; a void adds operation=void", async () => {
    const p = writer(answering(200, fixture("write-invoice")));
    await p.update(invoice, { id: "145", syncToken: "0" }, { requestId: "req-2" });
    await p.voidInvoice({ id: "145", syncToken: "1" }, { requestId: "req-3" });
    expect(JSON.parse(state.calls[0]!.body!)).toMatchObject({ Id: "145", SyncToken: "0", sparse: false });
    expect(new URL(state.calls[1]!.url).searchParams.get("operation")).toBe("void");
    expect(JSON.parse(state.calls[1]!.body!)).toEqual({ Id: "145", SyncToken: "1" });
  });

  it("a 401 refreshes once and repeats with the same requestid", async () => {
    state.apiStatuses = [401];
    const f = (async (url: string | URL, init?: RequestInit) => {
      if (String(url) === QBO_TOKEN_URL || state.apiStatuses.length) return fakeFetch(url, init);
      state.calls.push({ url: String(url), auth: null, body: null });
      return json(fixture("write-invoice"));
    }) as typeof fetch;
    await writer(f).write(invoice, { requestId: "req-4" });
    const ids = state.calls.filter((c) => c.url.includes("/invoice?")).map((c) => new URL(c.url).searchParams.get("requestid"));
    expect(ids).toEqual(["req-4", "req-4"]);
    expect(saved).toHaveLength(1);
  });

  it("a write that times out, drops, or answers nothing readable is OutcomeUnknown", async () => {
    state.hang = true;
    await expect(writer().write(invoice, { requestId: "r" })).rejects.toBeInstanceOf(OutcomeUnknown);
    const dropped = (async () => { throw new TypeError("socket hang up"); }) as unknown as typeof fetch;
    await expect(writer(dropped).write(invoice, { requestId: "r" })).rejects.toBeInstanceOf(OutcomeUnknown);
    await expect(writer(answering(200, {})).write(invoice, { requestId: "r" })).rejects.toBeInstanceOf(OutcomeUnknown);
  });

  it("refusals carry a code and plain words; 6210 is closed_period, 5010 stale_token", async () => {
    const refusal = async (code: string) => writer(answering(400, fault(code, "Books are closed"))).write(invoice, { requestId: "r" }).then(() => null, (e) => e);
    const closed = await refusal("6210");
    expect(closed).toBeInstanceOf(PushRefused);
    expect(closed.code).toBe("closed_period");
    expect(closed.message).toBe("Books are closed: detail");
    expect((await refusal("5010")).code).toBe("stale_token");
    expect((await refusal("2020")).code).toBe("2020");
  });

  it("429 is RateLimited; a 5xx answer to a write may have been made: OutcomeUnknown, marked as QuickBooks' trouble", async () => {
    expect(await reason(writer(answering(429, {})).write(invoice, { requestId: "r" }))).toBe("rate_limited");
    for (const status of [500, 502, 503, 504]) {
      const e = await writer(answering(status, {})).write(invoice, { requestId: "r" }).catch((x) => x);
      expect(e, String(status)).toBeInstanceOf(OutcomeUnknown);
      expect((e as OutcomeUnknown).serverError).toBe(true);
    }
    // A timeout is not QuickBooks saying it is in trouble.
    state.hang = true;
    expect(((await writer().write(invoice, { requestId: "r" }).catch((x) => x)) as OutcomeUnknown).serverError).toBe(false);
  });

  it("readOne and invoiceLink answer null for a record that is not there", async () => {
    const gone = writer(answering(400, fault("610")));
    expect(await gone.readOne("Invoice", "9")).toBeNull();
    expect(await gone.invoiceLink("9")).toBeNull();
    expect(await writer(answering(200, fixture("write-invoice"))).readOne("Invoice", "145")).toEqual({ id: "145", syncToken: "0" });
  });

  it("invoiceLink asks for the link and takes only https", async () => {
    const p = writer(answering(200, { Invoice: { Id: "145", InvoiceLink: "https://connect.intuit.com/t/x" } }));
    expect(await p.invoiceLink("145")).toBe("https://connect.intuit.com/t/x");
    expect(new URL(state.calls[0]!.url).searchParams.get("include")).toBe("invoiceLink");
    expect(await writer(answering(200, { Invoice: { Id: "1", InvoiceLink: "javascript:x" } })).invoiceLink("1")).toBeNull();
  });

  it("reads accounts, departments and what the company tracks", async () => {
    expect(await writer(answering(200, { QueryResponse: { Account: [{ Id: "35", Name: "Checking", AccountType: "Bank" }] } })).accounts()).toEqual([{ id: "35", name: "Checking", type: "Bank", active: true }]);
    expect(await writer(answering(200, { QueryResponse: {} })).departments()).toEqual([]);
    expect(await writer(answering(200, { Preferences: { AccountingInfoPrefs: { ClassTrackingPerTxnLine: true, TrackDepartments: false } } })).preferences()).toEqual({ classes: true, locations: false });
  });
});

describe("the sample company", () => {
  it("answers the same record for the same requestId, and reads back what it was given", async () => {
    const push = demoAccountingAdapter().push!;
    const record = { entity: "Customer", displayName: "4B Reyes", note: "n" } as const;
    const a = await push.write(record, { requestId: "same" });
    expect(await push.write(record, { requestId: "same" })).toEqual(a);
    expect((await push.write(record, { requestId: "other" })).id).not.toBe(a.id);
    expect((await push.accounts()).map((x) => x.type)).toEqual(expect.arrayContaining(["Bank", "Other Current Asset", "Expense", "Accounts Receivable"]));
  });
});
