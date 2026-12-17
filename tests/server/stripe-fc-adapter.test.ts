/**
 * The Stripe Financial Connections map, adapter and platform calls
 * (docs/spec-bank-feed-stripe.md §4, §5, §9 row 2.1). Every Stripe answer is a
 * fixture from tests/fixtures/stripe-fc; the Stripe client is a fake object
 * and the global fetch is a trap, so nothing here can touch the network.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applySyncPage, type StoredTransaction, type TransactionDraft } from "#core/shared/bank/plaid-map";
import {
  accountState,
  cursorText,
  emptyCursor,
  fcPage,
  fcToPlaidAccount,
  fcToPlaidTransaction,
  parseCursor,
  utcDate,
  type FcTransaction,
} from "#core/shared/bank/stripe-fc-map";
import type { BankFeedAdapter } from "#core/shared/connections/categories";
import { ProviderFailure, failureReasonOf } from "#core/server/connections/call";
import { adapterEntryOf, registeredProviders } from "#core/server/connections/index";
import { type FcStripe, fcCredentials, fcSealedOf, stripeFcAdapter } from "#core/server/connections/stripe-fc";
import { createSession, disconnect, ensureHolder, sessionAccounts, subscribe } from "#core/server/connections/stripe-fc-platform";
import { connectionKeysFrom, sealCredentials } from "#core/server/utils/connection-secrets";

const fixture = (name: string): any => JSON.parse(readFileSync(resolve(__dirname, "../fixtures/stripe-fc", `${name}.json`), "utf8"));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

const A = fixture("account.active").id as string;
const B = "fca_TestSecondAcct0001";
const CUSTOMER = "cus_TestHolder0001";
/** The provider's own error text: must never come out of the adapter. */
const STRIPE_TEXT = "This account has been disconnected.";

const realFetch = globalThis.fetch;
beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("the network must not be used in tests");
  });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as { useRuntimeConfig?: unknown }).useRuntimeConfig;
});

/** A Stripe error as stripe-node throws it. */
function stripeError(statusCode: number, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(STRIPE_TEXT), { type: "StripeInvalidRequestError", statusCode, raw: { message: STRIPE_TEXT }, ...extra });
}

interface Fake {
  stripe: FcStripe;
  lists: Array<Record<string, any>>;
  calls: string[];
}

/** A fake client: accounts by id, a list handler, and every call recorded. */
function fakeStripe(
  accounts: Record<string, any>,
  list: (params: Record<string, any>) => unknown = () => fixture("transactions.list.after-unchanged-refresh"),
  more: Partial<Record<string, (...a: any[]) => unknown>> = {},
): Fake {
  const lists: Array<Record<string, any>> = [];
  const calls: string[] = [];
  const answer = (name: string, run: () => unknown) => async () => {
    calls.push(name);
    return run();
  };
  const stripe: FcStripe = {
    financialConnections: {
      accounts: {
        retrieve: async (id: string) => {
          calls.push(`retrieve ${id}`);
          const a = accounts[id];
          if (a instanceof Error) throw a;
          if (!a) throw stripeError(404, { code: "resource_missing" });
          return clone(a);
        },
        disconnect: async (id: string) => {
          calls.push(`disconnect ${id}`);
          if (more.disconnect) return more.disconnect(id);
          return { ...clone(accounts[id] ?? {}), status: "disconnected" };
        },
        subscribe: async (id: string, p: any) => {
          calls.push(`subscribe ${id} ${p.features.join()}`);
          return clone(accounts[id]);
        },
        refresh: async (id: string, p: any) => {
          calls.push(`refresh ${id} ${p.features.join()}`);
          return clone(accounts[id]);
        },
      },
      transactions: {
        list: async (params: Record<string, any>) => {
          lists.push(params);
          calls.push(`list ${params.account}`);
          const r = list(params);
          if (r instanceof Error) throw r;
          return r instanceof Promise ? r : clone(r);
        },
      },
      sessions: {
        create: async (p: any, o: any) => (more.sessionCreate ? more.sessionCreate(p, o) : answer("session", () => fixture("session.customer"))()),
        retrieve: async (id: string) => (more.sessionRetrieve ? more.sessionRetrieve(id) : fixture("session.customer")),
      },
    },
    customers: { create: async (p: any, o: any) => (more.customerCreate ? more.customerCreate(p, o) : { id: "cus_TestNewHolder01" }) },
  };
  return { stripe, lists, calls };
}

const sealed = (accounts: string[]) => ({ mode: "test" as const, customer: CUSTOMER, accounts });

/** The second account: the active fixture with its own id and refresh. */
function accountB(refreshId = "fctxnref_TestSecondB01") {
  const b = fixture("account.active");
  b.id = B;
  b.last4 = "4321";
  b.transaction_refresh.id = refreshId;
  return b;
}

/** B's rows: two of A's fixture rows, re-pointed. */
function rowsB(): FcTransaction[] {
  return fixture("transactions.list").data.slice(0, 2).map((r: any, i: number) => ({ ...r, id: `fctxn_TestSecondRow0${i}`, account: B }));
}

/**
 * The sync's loop over pages, writing into `store` (external id → stored
 * row). `crashAfter` throws after that many pages are written, before the
 * final cursor is kept, as a crash would.
 */
async function runSync(
  adapter: BankFeedAdapter,
  cursor: string | null,
  store: Map<string, StoredTransaction & { id: string }>,
  crashAfter = Infinity,
) {
  const accountIds = new Map([[A, "acct-a"], [B, "acct-b"]]);
  const writes = { creates: [] as TransactionDraft[], updates: [] as Array<{ id: string; data: Partial<TransactionDraft> }>, removed: [] as string[] };
  let pages = 0;
  for (;;) {
    const page = await adapter.syncTransactions(cursor);
    const existing = new Map<string, StoredTransaction>();
    for (const id of [...page.modified.map((t) => t.transaction_id), ...page.removed]) if (store.has(id)) existing.set(id, store.get(id)!);
    const w = applySyncPage(existing, page, accountIds);
    for (const c of w.creates) store.set(c.external_id, { id: `row-${store.size + 1}`, ...c });
    for (const u of w.updates) {
      const row = [...store.values()].find((r) => r.id === u.id)!;
      Object.assign(row, u.data);
    }
    writes.creates.push(...w.creates);
    writes.updates.push(...w.updates);
    writes.removed.push(...w.removedIds);
    pages++;
    if (pages >= crashAfter) throw new Error("crash");
    cursor = page.nextCursor;
    if (!page.hasMore) break;
  }
  return { cursor: cursor!, pages, writes };
}

// ── The pure map ────────────────────────────────────────────────────────────

describe("the map", () => {
  it("makes no flip: +10000 cents is 100.00 in, -1000 is 10.00 out", () => {
    const store = new Map<string, any>();
    const page = fcPage(fixture("transactions.list").data);
    const w = applySyncPage(store, page, new Map([[A, "acct-a"]]));
    expect(w.creates.map((c) => c.amount)).toEqual([100, -100, -10, 100, -100, -10]);
    expect(w.creates[0]).toMatchObject({ external_id: "fctxn_1UnkxsTestPlatfmx8us9CM0", pending_external_id: null, name: "Typographic", pending: false, date: utcDate(1797449912) });
    expect(fcToPlaidTransaction({ id: "fctxn_x", account: A, amount: 10000, transacted_at: 0 }).amount).toBe(-100);
  });

  it("refuses a row with no id or a non-integer amount", () => {
    expect(() => fcToPlaidTransaction({ id: "", account: A, amount: 1, transacted_at: 0 })).toThrow();
    expect(() => fcToPlaidTransaction({ id: "fctxn_x", account: A, amount: 1.5, transacted_at: 0 })).toThrow();
  });

  it("accounts: name, mask, subtype and the balances in dollars; null balance; credit owed is negative", () => {
    expect(fcToPlaidAccount(fixture("account.active"))).toMatchObject({
      account_id: A,
      name: "Success",
      mask: "6789",
      subtype: "checking",
      balances: { current: 870, available: 880 },
    });
    expect(fcToPlaidAccount(fixture("account.inactive")).balances).toEqual({ current: null, available: null });
    const card = { ...fixture("account.active"), balance: { type: "credit", credit: { used: { usd: 12345 } } } };
    expect(fcToPlaidAccount(card).balances).toEqual({ current: -123.45, available: null });
  });

  it("account state and the deactivation date", () => {
    expect(accountState(fixture("account.active"))).toEqual({ state: "active", deactivatesOn: null });
    expect(accountState(fixture("account.inactive")).state).toBe("needs_relink");
    expect(accountState(fixture("account.disconnected")).state).toBe("disconnected");
    const up = accountState(fixture("account.upcoming-deactivation"));
    expect(up.state).toBe("active");
    expect(up.deactivatesOn).toBe(utcDate(1800130197));
  });

  it("a cursor that won't parse reads as empty; one that does round-trips", () => {
    expect(parseCursor("not json")).toEqual(emptyCursor());
    expect(parseCursor('{"v":2}')).toEqual(emptyCursor());
    expect(parseCursor(null)).toEqual(emptyCursor());
    const c = { v: 1 as const, refs: { [A]: "fctxnref_x" }, from: { [B]: "2026-11-02" }, run: { a: A, t: "fctxnref_y", s: "fctxn_last" } };
    expect(parseCursor(cursorText(c))).toEqual(c);
    expect(parseCursor(JSON.stringify({ ...c, from: { [B]: "soon" } })).from).toEqual({});
  });
});

// ── Pending, posted, void ───────────────────────────────────────────────────

describe("pending → posted, void", () => {
  const synthetic = fixture("transactions.synthetic-pending");
  const accountIds = new Map([[A, "acct-a"]]);

  it("a pending row that posts is the same row updated, so its match stays; a void hold is removed", () => {
    const store = new Map<string, any>();
    const first = applySyncPage(store, fcPage(synthetic.refreshA.data), accountIds);
    expect(first.creates.map((c) => [c.external_id, c.pending, c.amount])).toEqual([
      ["fctxn_SyntheticPending01", true, -42.5],
      ["fctxn_SyntheticPending02", true, -19.99],
    ]);
    // Stored, and the first one matched to a payment (the match is keyed by the row id).
    for (const [i, c] of first.creates.entries()) store.set(c.external_id, { id: `row-${i + 1}`, ...c });
    const matches = new Map([["row-1", "match-1"]]);

    const second = applySyncPage(store, fcPage(synthetic.refreshB.data), accountIds);
    expect(second.creates).toEqual([]);
    expect(second.updates).toEqual([{ id: "row-1", data: { amount: -45, pending: false } }]);
    expect(second.removedIds).toEqual(["row-2"]);
    expect(matches.get("row-1")).toBe("match-1");
  });

  it("a void row never seen writes nothing", () => {
    const w = applySyncPage(new Map(), fcPage(synthetic.refreshB.data.filter((r: any) => r.status === "void")), accountIds);
    expect(w).toEqual({ creates: [], updates: [], removedIds: [] });
  });
});

// ── The adapter ─────────────────────────────────────────────────────────────

describe("the adapter", () => {
  /** A: the six-row fixture then an empty last page; B: two rows on one page. */
  const twoAccounts = () =>
    fakeStripe({ [A]: fixture("account.active"), [B]: accountB() }, (p) => {
      if (p.account === B) return { object: "list", data: rowsB(), has_more: false };
      return p.starting_after ? fixture("transactions.list.after-unchanged-refresh") : fixture("transactions.list");
    });

  it("pages across two accounts with the cursor, then a replay writes nothing", async () => {
    const fake = twoAccounts();
    const adapter = stripeFcAdapter(sealed([A, B]), { stripe: fake.stripe });
    const store = new Map<string, any>();
    const one = await runSync(adapter, null, store);
    expect(one.pages).toBe(3);
    expect(one.writes.creates).toHaveLength(8);
    const lastA = fixture("transactions.list").data.at(-1).id;
    expect(fake.lists).toEqual([
      { account: A, limit: 100 },
      { account: A, limit: 100, starting_after: lastA },
      { account: B, limit: 100 },
    ]);
    const c = parseCursor(one.cursor);
    expect(c).toEqual({ v: 1, refs: { [A]: fixture("account.active").transaction_refresh.id, [B]: "fctxnref_TestSecondB01" }, from: {}, run: null });

    // The same refreshes again: nothing is listed, nothing written.
    fake.lists.length = 0;
    const two = await runSync(adapter, one.cursor, store);
    expect(fake.lists).toEqual([]);
    expect(two.writes).toEqual({ creates: [], updates: [], removed: [] });

    // A new refresh on A: listed strictly after the saved ref; the same rows write nothing.
    const fake2 = fakeStripe({ [A]: { ...fixture("account.active"), transaction_refresh: { id: "fctxnref_TestNewer01", status: "succeeded" } }, [B]: accountB() }, (p) =>
      p.account === B ? { object: "list", data: rowsB(), has_more: false } : { ...fixture("transactions.list"), has_more: false },
    );
    const three = await runSync(stripeFcAdapter(sealed([A, B]), { stripe: fake2.stripe }), one.cursor, store);
    expect(fake2.lists).toEqual([{ account: A, limit: 100, transaction_refresh: { after: c.refs[A] } }]);
    expect(three.writes).toEqual({ creates: [], updates: [], removed: [] });
    expect(parseCursor(three.cursor).refs[A]).toBe("fctxnref_TestNewer01");
  });

  it("a crash after page 1 leaves the cursor, and the rerun writes no duplicate", async () => {
    const adapter = stripeFcAdapter(sealed([A, B]), { stripe: twoAccounts().stripe });
    const store = new Map<string, any>();
    await expect(runSync(adapter, null, store, 1)).rejects.toThrow("crash");
    expect(store.size).toBe(6);
    // The stored cursor is still the old one (null): the whole pass again.
    const rerun = await runSync(adapter, null, store);
    expect(rerun.writes.creates.map((c) => c.account)).toEqual(["acct-b", "acct-b"]);
    expect(rerun.writes.updates).toEqual([]);
    expect(store.size).toBe(8);
  });

  it("`from` drops rows dated before the cutover", async () => {
    const rows = fixture("transactions.list").data;
    const from = utcDate(rows[2].transacted_at);
    const cursor = cursorText({ ...emptyCursor(), from: { [A]: from } });
    const fake = fakeStripe({ [A]: fixture("account.active") }, () => ({ ...fixture("transactions.list"), has_more: false }));
    const page = await stripeFcAdapter(sealed([A]), { stripe: fake.stripe }).syncTransactions(cursor);
    expect(page.modified.map((t) => t.transaction_id)).toEqual(rows.slice(0, 3).map((r: any) => r.id));
    expect(page.modified.every((t) => t.date >= from)).toBe(true);
    expect(parseCursor(page.nextCursor).from).toEqual({ [A]: from });
  });

  it("an account whose refresh has not succeeded gives no rows and keeps its ref", async () => {
    const pending = { ...fixture("account.active"), transaction_refresh: { id: "fctxnref_TestPending01", status: "pending" } };
    const fake = fakeStripe({ [A]: pending });
    const before = cursorText({ ...emptyCursor(), refs: { [A]: "fctxnref_Old" } });
    const page = await stripeFcAdapter(sealed([A]), { stripe: fake.stripe }).syncTransactions(before);
    expect(fake.lists).toEqual([]);
    expect(page.modified).toEqual([]);
    expect(page.hasMore).toBe(false);
    expect(parseCursor(page.nextCursor).refs).toEqual({ [A]: "fctxnref_Old" });
  });

  it("an inactive or disconnected account gives no rows and the others sync; none active gives provider_auth", async () => {
    for (const name of ["account.inactive", "account.disconnected"]) {
      const dead = { ...fixture(name), id: "fca_TestDeadAcct0001" };
      // Dead first, then A: the dead one is skipped unlisted and undescribed, A's rows come through.
      const fake = fakeStripe({ [dead.id]: dead, [A]: fixture("account.active") }, (p) =>
        p.account === A ? { ...fixture("transactions.list"), has_more: false } : stripeError(400, { type: "invalid_request_error" }),
      );
      const adapter = stripeFcAdapter(sealed([dead.id, A]), { stripe: fake.stripe });
      const first = await adapter.syncTransactions(null);
      expect(first.modified).toEqual([]);
      expect(first.accounts).toEqual([]);
      expect(first.hasMore).toBe(true);
      const second = await adapter.syncTransactions(first.nextCursor);
      expect(second.modified).toHaveLength(fixture("transactions.list").data.length);
      expect(second.hasMore).toBe(false);
      expect(parseCursor(second.nextCursor).refs[dead.id]).toBeUndefined();
      expect(fake.lists.map((l) => l.account)).toEqual([A]);
      expect(await adapter.test()).toEqual({ ok: true });

      // Alone (or with a gone one), nothing is active: the row needs re-linking.
      const lone = fakeStripe({ [dead.id]: dead }, () => stripeError(400, { type: "invalid_request_error" }));
      const only = stripeFcAdapter(sealed([dead.id, "fca_TestMissing00001"]), { stripe: lone.stripe });
      const e = await only.syncTransactions(null).catch((x) => x);
      expect(e).toBeInstanceOf(ProviderFailure);
      expect(failureReasonOf(e)).toBe("provider_auth");
      expect(lone.lists).toEqual([]);
      expect(await only.test()).toMatchObject({ ok: false, reason: "provider_auth" });
    }
  });

  it("maps every Stripe failure to our reason, with none of Stripe's text", async () => {
    const error = console.error;
    console.error = vi.fn();
    try {
      const cases: Array<[unknown, string]> = [
        [stripeError(404, { code: "resource_missing" }), "provider_auth"],
        [stripeError(401), "provider_down"],
        [stripeError(403), "provider_down"],
        [stripeError(429, { code: "rate_limit" }), "provider_down"],
        [stripeError(500), "provider_down"],
        [stripeError(400, { type: "invalid_request_error" }), "provider_down"],
        [Object.assign(new Error(STRIPE_TEXT), { type: "StripeConnectionError" }), "provider_down"],
      ];
      for (const [err, reason] of cases) {
        const fake = fakeStripe({ [A]: fixture("account.active") }, () => err);
        const e = await stripeFcAdapter(sealed([A]), { stripe: fake.stripe }).syncTransactions(null).catch((x) => x);
        expect(e).toBeInstanceOf(ProviderFailure);
        expect(failureReasonOf(e)).toBe(reason);
        expect(`${e.message} ${JSON.stringify(e)}`).not.toContain(STRIPE_TEXT);
      }
      // The key refused is logged as configuration, without Stripe's text.
      const logged = (console.error as any).mock.calls.flat().join(" ");
      expect(logged).toContain("configuration");
      expect(logged).not.toContain(STRIPE_TEXT);
    } finally {
      console.error = error;
    }
  });

  it("an answer not shaped as expected is provider_down; an abort is provider_timeout", async () => {
    const odd = fakeStripe({ [A]: fixture("account.active") }, () => ({ nope: true }));
    expect(failureReasonOf(await stripeFcAdapter(sealed([A]), { stripe: odd.stripe }).syncTransactions(null).catch((x) => x))).toBe("provider_down");

    const controller = new AbortController();
    const hang = fakeStripe({ [A]: fixture("account.active") }, () => new Promise(() => {}));
    const p = stripeFcAdapter(sealed([A]), { stripe: hang.stripe, signal: controller.signal }).syncTransactions(null);
    setTimeout(() => controller.abort(), 0);
    expect(failureReasonOf(await p.catch((x) => x))).toBe("provider_timeout");
  });

  it("listAccounts, removeItem (idempotent) and refresh only where Stripe allows it", async () => {
    const upcoming = fixture("account.upcoming-deactivation");
    const accounts = {
      [A]: fixture("account.active"), // next refresh at 1797538143
      [B]: { ...accountB(), balance_refresh: { status: "pending", next_refresh_available_at: null } },
      [upcoming.id]: upcoming,
      fca_TestGoneAway0001: fixture("account.disconnected"),
    };
    const fake = fakeStripe(accounts, undefined, {
      disconnect: (id: string) => {
        if (id === "fca_TestMissing00001") throw stripeError(404, { code: "resource_missing" });
        return { id, status: "disconnected" };
      },
    });
    const ids = [A, B, upcoming.id, "fca_TestGoneAway0001"];
    const adapter = stripeFcAdapter(sealed(ids), { stripe: fake.stripe, now: () => 1797538200 });
    expect((await adapter.listAccounts()).map((a) => a.account_id)).toEqual(ids.map((id) => accounts[id].id));

    const balance = await adapter.refresh!("balance");
    // A is past its next refresh, the upcoming one has never refreshed; B's is running; the disconnected one is skipped.
    expect(balance.asked).toEqual([A, upcoming.id]);
    expect(fake.calls).toContain(`refresh ${A} balance`);
    const early = stripeFcAdapter(sealed([A]), { stripe: fake.stripe, now: () => 1797538100 });
    expect((await early.refresh!("transactions")).asked).toEqual([]);

    await stripeFcAdapter(sealed([A, "fca_TestMissing00001"]), { stripe: fake.stripe }).removeItem();
    expect(fake.calls.filter((c) => c.startsWith("disconnect"))).toEqual([`disconnect ${A}`, "disconnect fca_TestMissing00001"]);
  });
});

// ── Sealed values and the registry ──────────────────────────────────────────

describe("sealed values and the registry", () => {
  it("accounts are sealed as one string and read back", () => {
    const creds = fcCredentials(sealed([A, B]));
    expect(creds).toEqual({ mode: "test", customer: CUSTOMER, accounts: `${A},${B}` });
    expect(fcSealedOf(creds)).toEqual(sealed([A, B]));
    expect(fcSealedOf({ mode: "staging", customer: CUSTOMER, accounts: A })).toBeNull();
    expect(fcSealedOf({ accessToken: "x" })).toBeNull();
  });

  it("is registered, not addable by typing, and needs the mode's key", () => {
    const entry = adapterEntryOf("stripe_fc")!;
    expect(entry).not.toBeNull();
    expect(entry.addable).toBe(false);
    expect(registeredProviders()).not.toContain("stripe_fc");
    const ctx = { settings: null, signal: new AbortController().signal, saveCredentials: async () => {} };
    expect(() => entry.create("bank_feed", { ...ctx, credentials: {} })).toThrow(ProviderFailure);
    vi.stubGlobal("useRuntimeConfig", () => ({ stripeSecretKeyTest: "", stripeSecretKeyLive: "" }));
    expect(() => entry.create("bank_feed", { ...ctx, credentials: fcCredentials(sealed([A])) })).toThrow(
      expect.objectContaining({ statusCode: 503, data: { reason: "stripe_fc_not_configured" } }),
    );
  });
});

// ── Platform calls ──────────────────────────────────────────────────────────

describe("platform calls", () => {
  const KEY = randomBytes(32).toString("base64");
  const keys = connectionKeysFrom(KEY);
  const ORG = "org-fc-1";

  it("the holder is reused from a row in the same mode, else created with the app tag and idempotency key", async () => {
    const created: any[] = [];
    const fake = fakeStripe({}, undefined, { customerCreate: (p: any, o: any) => (created.push([p, o]), { id: "cus_TestNewHolder01" }) });
    const live = sealCredentials(fcCredentials({ mode: "live", customer: "cus_LiveHolder00001", accounts: [A] }), ORG, keys).sealed;
    const test = sealCredentials(fcCredentials(sealed([A])), ORG, keys).sealed;

    expect(await ensureHolder(ORG, "test", { stripe: fake.stripe, keys, rows: async () => [{ secret: "garbage" }, { secret: live }, { secret: test }] })).toBe(CUSTOMER);
    expect(created).toEqual([]);

    expect(await ensureHolder(ORG, "test", { stripe: fake.stripe, keys, rows: async () => [{ secret: live }] })).toBe("cus_TestNewHolder01");
    expect(created).toHaveLength(1);
    expect(created[0][0].metadata).toMatchObject({ organization_id: ORG, purpose: "bank_feed" });
    expect(created[0][0].metadata.app).toBeTruthy();
    expect(created[0][1]).toEqual({ idempotencyKey: `bank-holder:${ORG}:test` });
  });

  it("a Session for the customer: transactions and balances, US, no return_url, no prefetch", async () => {
    let params: any;
    const fake = fakeStripe({}, undefined, { sessionCreate: (p: any) => ((params = p), { id: "fcsess_TestSession01", client_secret: "fcsess_client_secret_redacted" }) });
    expect(await createSession({ customer: CUSTOMER, mode: "test" }, { stripe: fake.stripe })).toEqual({ sessionId: "fcsess_TestSession01", clientSecret: "fcsess_client_secret_redacted" });
    expect(params).toEqual({ account_holder: { type: "customer", customer: CUSTOMER }, permissions: ["transactions", "balances"], filters: { countries: ["US"] } });
  });

  it("the Session's accounts are read from Stripe, and refused when its holder is not the org's", async () => {
    const session = { ...fixture("session.customer"), id: "fcsess_TestSession01", accounts: { object: "list", data: [fixture("account.active")], has_more: false } };
    const fake = fakeStripe({}, undefined, { sessionRetrieve: () => clone(session) });
    const got = await sessionAccounts({ sessionId: "fcsess_TestSession01", customer: CUSTOMER, mode: "test" }, { stripe: fake.stripe });
    expect(got.accounts.map((a) => a.id)).toEqual([A]);
    expect(got.institution).toBe("StripeBank");
    await expect(sessionAccounts({ sessionId: "fcsess_TestSession01", customer: "cus_SomeoneElse0001", mode: "test" }, { stripe: fake.stripe })).rejects.toMatchObject({
      statusCode: 403,
      data: { reason: "session_not_ours" },
    });
    await expect(sessionAccounts({ sessionId: "not-a-session", customer: CUSTOMER, mode: "test" }, { stripe: fake.stripe })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("subscribe asks for transactions; disconnect is idempotent; failures carry no Stripe text", async () => {
    const fake = fakeStripe({ [A]: fixture("account.active") }, undefined, {
      disconnect: (id: string) => {
        if (id === "fca_TestMissing00001") throw stripeError(404, { code: "resource_missing" });
        if (id === "fca_TestBroken000001") throw stripeError(500);
        return { id, status: "disconnected" };
      },
    });
    await subscribe({ account: A, mode: "test" }, { stripe: fake.stripe });
    expect(fake.calls).toContain(`subscribe ${A} transactions`);
    await disconnect({ account: A, mode: "test" }, { stripe: fake.stripe });
    await disconnect({ account: "fca_TestMissing00001", mode: "test" }, { stripe: fake.stripe });
    const e = await disconnect({ account: "fca_TestBroken000001", mode: "test" }, { stripe: fake.stripe }).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 502, data: { reason: "provider_down" } });
    expect(`${e.message} ${e.statusMessage}`).not.toContain(STRIPE_TEXT);
  });

  it("missing keys for the mode answer 503 stripe_fc_not_configured", async () => {
    vi.stubGlobal("useRuntimeConfig", () => ({ stripeSecretKeyTest: "", stripeSecretKeyLive: "" }));
    await expect(createSession({ customer: CUSTOMER, mode: "live" })).rejects.toMatchObject({ statusCode: 503, data: { reason: "stripe_fc_not_configured" } });
  });
});
