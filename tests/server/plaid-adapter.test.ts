/**
 * The Plaid adapter and platform calls (docs/spec-bank-accounts.md §7), and the
 * demo bank adapter. Every Plaid answer is a hand-written fixture
 * (tests/fixtures/plaid); every call goes through an injected fetch, and the
 * global fetch is a trap, so nothing here can touch the network.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applySyncPage, toAccountDraft, type StoredTransaction } from "#core/shared/bank/plaid-map";
import { failureReasonOf, ProviderFailure } from "#core/server/connections/call";
import { adapterEntryOf } from "#core/server/connections/index";
import { PLAID_BASE_URLS, isMutationDuringPagination, plaidAdapter, type PlaidFailure, plaidConfigOf, type PlaidConfig } from "#core/server/connections/plaid";
import { createLinkToken, exchangePublicToken } from "#core/server/connections/plaid-platform";
import { DEMO_BANK_PENDING_ID, DEMO_BANK_POSTED_ID, demoBankAdapter } from "#core/server/connections/demo";

const fixture = (name: string): any => JSON.parse(readFileSync(resolve(__dirname, "../fixtures/plaid", `${name}.json`), "utf8"));

const CONFIG: PlaidConfig = { clientId: "client-fixture", secret: "secret-fixture-do-not-log", env: "sandbox", redirectUri: "https://example.test/bank/oauth" };
const TOKEN = "access-sandbox-fixture-0001";

interface Call {
  url: string;
  headers: Record<string, string>;
  body: any;
}

/** A fetch that answers from `routes` (path → status and body, or a function), and records every call. */
function fakeFetch(routes: Record<string, { status?: number; body: unknown } | ((call: Call) => { status?: number; body: unknown })>) {
  const calls: Call[] = [];
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const call: Call = { url: String(url), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body ?? "{}")) };
    calls.push(call);
    const path = new URL(call.url).pathname;
    const route = routes[path];
    if (!route) throw new Error(`unexpected path ${path}`);
    const r = typeof route === "function" ? route(call) : route;
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  });
  return { fetch: f as unknown as typeof fetch, calls };
}

const realFetch = globalThis.fetch;
beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("the network must not be used in tests");
  });
});
afterEach(() => {
  // Not unstubAllGlobals: tests/setup.ts stubs createError for the whole run.
  globalThis.fetch = realFetch;
  delete (globalThis as { useRuntimeConfig?: unknown }).useRuntimeConfig;
});

const syncRoute = (call: Call) => {
  const next = { undefined: "transactions-sync-1", "cursor-fixture-1": "transactions-sync-2", "cursor-fixture-2": "transactions-sync-3" }[String(call.body.cursor)];
  if (!next) throw new Error(`unexpected cursor ${call.body.cursor}`);
  return { body: fixture(next) };
};

describe("every fixture maps", () => {
  it("accounts", async () => {
    const { fetch } = fakeFetch({ "/accounts/get": { body: fixture("accounts-get") } });
    const accounts = await plaidAdapter(TOKEN, { config: CONFIG, fetch }).listAccounts();
    expect(accounts.map(toAccountDraft)).toEqual([
      { external_id: "acct-fixture-chk", name: "Plaid Checking", mask: "0000", subtype: "checking", balance_current: 110, balance_available: 100 },
      { external_id: "acct-fixture-sav", name: "Plaid Saving", mask: "1111", subtype: "savings", balance_current: 210.55, balance_available: 200 },
    ]);
  });

  it("three sync pages, in order, through applySyncPage", async () => {
    const { fetch, calls } = fakeFetch({ "/transactions/sync": syncRoute });
    const adapter = plaidAdapter(TOKEN, { config: CONFIG, fetch });
    const accountIds = new Map([["acct-fixture-chk", "chk"], ["acct-fixture-sav", "sav"]]);
    const stored = new Map<string, StoredTransaction>();
    let cursor: string | null = null;
    const created: string[] = [];
    const removed: string[] = [];
    const updated: Array<{ id: string; external_id?: string; amount?: number }> = [];
    let pages = 0;
    for (;;) {
      const page = await adapter.syncTransactions(cursor);
      pages++;
      // Stored rows the page names, as the sync's batch read would find them.
      const existing = new Map<string, StoredTransaction>();
      for (const id of [...page.added.flatMap((t) => [t.transaction_id, t.pending_transaction_id ?? ""]), ...page.modified.map((t) => t.transaction_id), ...page.removed]) {
        if (id && stored.has(id)) existing.set(id, stored.get(id)!);
      }
      const w = applySyncPage(existing, page, accountIds);
      for (const c of w.creates) {
        created.push(c.external_id);
        stored.set(c.external_id, c.external_id);
      }
      for (const u of w.updates) updated.push({ id: u.id, external_id: u.data.external_id, amount: u.data.amount });
      removed.push(...w.removedIds);
      cursor = page.nextCursor;
      if (!page.hasMore) break;
    }
    expect(pages).toBe(3);
    expect(calls.map((c) => c.body.cursor)).toEqual([undefined, "cursor-fixture-1", "cursor-fixture-2"]);
    expect(created).toEqual(["txn-fixture-001", "txn-fixture-002", "txn-fixture-003", "txn-fixture-004", "txn-fixture-005"]);
    // modified: the amount changed and the sign is flipped (455.5 out is -455.5 in).
    expect(updated).toContainEqual(expect.objectContaining({ id: "txn-fixture-001", amount: -455.5 }));
    // the pending row is replaced in place by its posted row, not removed; the real removal is.
    expect(updated).toContainEqual(expect.objectContaining({ id: "txn-fixture-003", external_id: "txn-fixture-006" }));
    expect(removed).toEqual(["txn-fixture-002"]);
    expect(cursor).toBe("cursor-fixture-3");
  });

  it("removed ids come through bare, accounts of a page through as given", async () => {
    const { fetch } = fakeFetch({ "/transactions/sync": () => ({ body: fixture("transactions-sync-3") }) });
    const page = await plaidAdapter(TOKEN, { config: CONFIG, fetch }).syncTransactions("cursor-fixture-2");
    expect(page.removed).toEqual(["txn-fixture-003", "txn-fixture-002"]);
    expect(page.accounts).toHaveLength(2);
    expect(page.hasMore).toBe(false);
  });

  it("link token, exchange and item/get (the institution), item/remove, test()", async () => {
    const { fetch, calls } = fakeFetch({
      "/link/token/create": { body: fixture("link-token-create") },
      "/item/public_token/exchange": { body: fixture("public-token-exchange") },
      "/item/get": { body: fixture("item-get") },
      "/item/remove": { body: fixture("item-remove") },
    });
    expect(await createLinkToken({ orgId: "org-1" }, { config: CONFIG, fetch })).toEqual({ linkToken: "link-sandbox-0000000000000000", expiration: "2026-12-05T16:00:00Z" });
    expect(await exchangePublicToken("public-sandbox-x", { config: CONFIG, fetch })).toEqual({
      accessToken: TOKEN,
      itemId: "item-fixture-0001",
      institutionId: "ins_fixture_1",
    });
    const adapter = plaidAdapter(TOKEN, { config: CONFIG, fetch });
    expect(await adapter.test()).toEqual({ ok: true });
    await adapter.removeItem();
    expect(calls.at(-1)!.url).toBe("https://sandbox.plaid.com/item/remove");
  });
});

describe("requests", () => {
  it("the link token asks for transactions, 730 days, the redirect URI and org:<id>; update mode asks for no products", async () => {
    const { fetch, calls } = fakeFetch({ "/link/token/create": { body: fixture("link-token-create") } });
    await createLinkToken({ orgId: "org-9" }, { config: CONFIG, fetch });
    await createLinkToken({ orgId: "org-9", accessToken: TOKEN }, { config: CONFIG, fetch });
    expect(calls[0]!.body).toMatchObject({
      products: ["transactions"],
      transactions: { days_requested: 730 },
      redirect_uri: CONFIG.redirectUri,
      user: { client_user_id: "org:org-9" },
    });
    expect(calls[0]!.body.access_token).toBeUndefined();
    expect(calls[1]!.body.access_token).toBe(TOKEN);
    expect(calls[1]!.body.products).toBeUndefined();
  });

  it("sends the keys in headers and the token in the body, to the sandbox or production host", async () => {
    for (const env of ["sandbox", "production"] as const) {
      const { fetch, calls } = fakeFetch({ "/accounts/get": { body: fixture("accounts-get") } });
      await plaidAdapter(TOKEN, { config: { ...CONFIG, env }, fetch }).listAccounts();
      expect(calls[0]!.url).toBe(`${PLAID_BASE_URLS[env]}/accounts/get`);
      expect(calls[0]!.headers["PLAID-CLIENT-ID"]).toBe("client-fixture");
      expect(calls[0]!.headers["PLAID-SECRET"]).toBe(CONFIG.secret);
      expect(calls[0]!.body).toEqual({ access_token: TOKEN });
    }
    expect(PLAID_BASE_URLS.sandbox).toBe("https://sandbox.plaid.com");
    expect(PLAID_BASE_URLS.production).toBe("https://production.plaid.com");
  });

  it("the config: empty env is sandbox, a bad env or a missing key is none", () => {
    expect(plaidConfigOf({ plaidClientId: "a", plaidSecret: "b", plaidEnv: "" })?.env).toBe("sandbox");
    expect(plaidConfigOf({ plaidClientId: "a", plaidSecret: "b", plaidEnv: "Production" })?.env).toBe("production");
    expect(plaidConfigOf({ plaidClientId: "a", plaidSecret: "b", plaidEnv: "development" })).toBeNull();
    expect(plaidConfigOf({ plaidClientId: "a", plaidSecret: "" })).toBeNull();
    expect(plaidConfigOf({})).toBeNull();
  });
});

describe("error mapping", () => {
  const sync = (status: number, body: unknown) => plaidAdapter(TOKEN, { config: CONFIG, fetch: fakeFetch({ "/transactions/sync": { status, body } }).fetch }).syncTransactions(null);

  it("ITEM_LOGIN_REQUIRED, INVALID_ACCESS_TOKEN and ITEM_NOT_FOUND are provider_auth", async () => {
    for (const code of ["ITEM_LOGIN_REQUIRED", "INVALID_ACCESS_TOKEN", "ITEM_NOT_FOUND"]) {
      const e = await sync(400, { ...fixture("error-item-login-required"), error_code: code }).catch((x) => x);
      expect(failureReasonOf(e)).toBe("provider_auth");
      expect((e as PlaidFailure).code).toBe(code);
    }
  });

  it("401 and 403 are provider_auth", async () => {
    for (const status of [401, 403]) expect(failureReasonOf(await sync(status, {}).catch((x) => x))).toBe("provider_auth");
  });

  it("RATE_LIMIT_EXCEEDED, 5xx and other 400s are provider_down", async () => {
    expect(failureReasonOf(await sync(429, fixture("error-rate-limit")).catch((x) => x))).toBe("provider_down");
    expect(failureReasonOf(await sync(500, {}).catch((x) => x))).toBe("provider_down");
    expect(failureReasonOf(await sync(400, { error_code: "INVALID_FIELD" }).catch((x) => x))).toBe("provider_down");
  });

  it("MUTATION_DURING_PAGINATION is provider_down, flagged so the sync can restart", async () => {
    const e = (await sync(400, fixture("error-mutation-during-pagination")).catch((x) => x)) as PlaidFailure;
    expect(failureReasonOf(e)).toBe("provider_down");
    expect(isMutationDuringPagination(e)).toBe(true);
  });

  it("a body that is not JSON, or not the shape, is provider_down", async () => {
    const html = vi.fn(async () => new Response("<html>nope</html>", { status: 200 })) as unknown as typeof fetch;
    expect(failureReasonOf(await plaidAdapter(TOKEN, { config: CONFIG, fetch: html }).listAccounts().catch((x) => x))).toBe("provider_down");
    expect(failureReasonOf(await sync(200, { added: [], modified: [], removed: [] }).catch((x) => x))).toBe("provider_down");
  });

  it("no part of Plaid's error body, the token or the secret reaches the error", async () => {
    for (const name of ["error-item-login-required", "error-rate-limit", "error-mutation-during-pagination"]) {
      const e = await sync(400, fixture(name)).catch((x) => x);
      const seen = JSON.stringify({ m: e.message, n: e.name, r: e.reason, c: e.code, s: String(e.stack).split("\n")[0] });
      for (const leak of ["SECRET-0000", "rate limit exceeded", "Underlying transaction", TOKEN, CONFIG.secret, "req-err"]) expect(seen).not.toContain(leak);
      expect(e).toBeInstanceOf(ProviderFailure);
    }
  });

  it("test() reports our own sentence, never Plaid's", async () => {
    const { fetch } = fakeFetch({ "/item/get": { status: 400, body: fixture("error-item-login-required") } });
    const r = await plaidAdapter(TOKEN, { config: CONFIG, fetch }).test();
    expect(r).toMatchObject({ ok: false, reason: "provider_auth" });
    expect(JSON.stringify(r)).not.toContain("SECRET-0000");
  });

  it("a timeout aborts the fetch and reads as provider_timeout", async () => {
    const controller = new AbortController();
    const hang = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))))
    ) as unknown as typeof fetch;
    const p = plaidAdapter(TOKEN, { config: CONFIG, fetch: hang, signal: controller.signal }).listAccounts().catch((x) => x);
    controller.abort();
    expect(failureReasonOf(await p)).toBe("provider_timeout");
  });
});

describe("missing keys", () => {
  it("platform calls answer 503 plaid_not_configured, before any request", async () => {
    const { fetch, calls } = fakeFetch({});
    for (const run of [() => createLinkToken({ orgId: "o" }, { config: null, fetch }), () => exchangePublicToken("public-x", { config: null, fetch })]) {
      const e = await run().catch((x) => x);
      expect(e.statusCode).toBe(503);
      expect(e.data).toEqual({ reason: "plaid_not_configured" });
    }
    expect(calls).toHaveLength(0);
  });

  it("the runtime keys are read when no config is passed", async () => {
    vi.stubGlobal("useRuntimeConfig", () => ({ plaidClientId: "", plaidSecret: "", plaidEnv: "", plaidRedirectUri: "" }));
    expect(((await createLinkToken({ orgId: "o" }).catch((x) => x)) as any).statusCode).toBe(503);
  });

  it("the registered adapter answers 503 without keys and is made with them", () => {
    const entry = adapterEntryOf("plaid")!;
    expect(entry.credentialFields).toEqual([]);
    const ctx = { credentials: { accessToken: TOKEN, itemId: "item-fixture-0001" }, settings: null, signal: new AbortController().signal };
    vi.stubGlobal("useRuntimeConfig", () => ({ plaidClientId: "", plaidSecret: "" }));
    try {
      entry.create("bank_feed", ctx);
      expect.unreachable();
    } catch (e) {
      expect((e as any).statusCode).toBe(503);
    }
    vi.stubGlobal("useRuntimeConfig", () => ({ plaidClientId: "c", plaidSecret: "s", plaidEnv: "sandbox" }));
    expect(entry.create("bank_feed", ctx)).toMatchObject({ provider: "plaid", category: "bank_feed" });
  });
});

describe("the demo bank adapter", () => {
  const now = () => new Date("2026-12-05T12:00:00Z");

  it("serves bank_feed with no network, and the registry hands it out", async () => {
    expect(adapterEntryOf("demo")!.create("bank_feed", { credentials: {}, settings: null, signal: new AbortController().signal })).toMatchObject({ provider: "demo", category: "bank_feed" });
    expect(await demoBankAdapter(now).test()).toEqual({ ok: true });
    expect((await demoBankAdapter(now).listAccounts()).map((a) => a.account_id)).toEqual(["demo-acct-1", "demo-acct-2"]);
  });

  it("pages with fake cursors to the end; about 60 days; transfer pair, deposit and pending-to-posted all map", async () => {
    const adapter = demoBankAdapter(now);
    const accountIds = new Map([["demo-acct-1", "a1"], ["demo-acct-2", "a2"]]);
    const stored = new Map<string, StoredTransaction>();
    const creates: any[] = [];
    let removed: string[] = [];
    let updates: any[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await adapter.syncTransactions(cursor);
      pages++;
      const existing = new Map<string, StoredTransaction>();
      for (const id of [...page.added.flatMap((t) => [t.transaction_id, t.pending_transaction_id ?? ""]), ...page.removed]) if (id && stored.has(id)) existing.set(id, stored.get(id)!);
      const w = applySyncPage(existing, page, accountIds);
      for (const c of w.creates) {
        creates.push(c);
        stored.set(c.external_id, c.external_id);
      }
      removed = removed.concat(w.removedIds);
      updates = updates.concat(w.updates);
      cursor = page.nextCursor;
      if (!page.hasMore) break;
    } while (pages < 20);
    expect(pages).toBeGreaterThan(1);
    expect(creates.length).toBeGreaterThan(20);
    const days = creates.map((c) => c.date).sort();
    expect((Date.parse(days.at(-1)!) - Date.parse(days[0]!)) / 86400000).toBeGreaterThan(50);
    expect(creates.find((c) => c.external_id === "demo-txn-xfer-out").amount).toBe(-1500);
    expect(creates.find((c) => c.external_id === "demo-txn-xfer-in").amount).toBe(1500);
    expect(creates.find((c) => c.external_id === "demo-txn-deposit-1").amount).toBe(3250);
    // pending posted: the pending row is updated in place to the posted id, nothing removed.
    expect(creates.find((c) => c.external_id === DEMO_BANK_PENDING_ID).pending).toBe(true);
    expect(updates).toContainEqual(expect.objectContaining({ id: DEMO_BANK_PENDING_ID, data: expect.objectContaining({ external_id: DEMO_BANK_POSTED_ID }) }));
    expect(removed).toEqual([]);
  });

  it("is deterministic for a clock and refuses nothing on removeItem", async () => {
    const a = await demoBankAdapter(now).syncTransactions(null);
    const b = await demoBankAdapter(now).syncTransactions(null);
    expect(a).toEqual(b);
    await expect(demoBankAdapter(now).removeItem()).resolves.toBeUndefined();
  });
});
