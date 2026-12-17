/**
 * `financial_connections.account.*` on the platform endpoint
 * (docs/spec-bank-feed-stripe.md §6, package 3.2): routed before the community
 * resolver and the account guard, the organization found through the
 * connection row, an account nobody here linked (Earnest, pay-by-bank) or a
 * mode mismatch ignored with 200, status events read the accounts again, and
 * `refreshed_transactions` syncs. Events are the spike's fixtures with our
 * ids; Stripe is a stub; Directus is the stateful in-memory double.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";
import { MemoryDirectus } from "./support/memory-directus";
import { LEDGER_UNIQUE } from "./support/webhook-ids";

const fc = vi.hoisted(() => ({ accounts: {} as Record<string, any>, calls: [] as string[], down: false }));
const { constructEvent } = vi.hoisted(() => ({ constructEvent: vi.fn() }));

vi.mock("stripe", () => {
  class StripeError extends Error {}
  const account = (name: string, id: string) => {
    fc.calls.push(`${name} ${id}`);
    if (fc.down) throw Object.assign(new Error("secret-ish text"), { statusCode: 500 });
    if (!fc.accounts[id]) throw Object.assign(new Error("secret-ish text"), { statusCode: 404, code: "resource_missing" });
    return fc.accounts[id];
  };
  function MockStripe(this: any) {
    this.webhooks = { constructEvent };
    this.financialConnections = {
      accounts: {
        retrieve: async (id: string) => account("retrieve", id),
        refresh: async (id: string) => account("refresh", id),
      },
      transactions: { list: async (p: any) => ({ data: account("list", p.account).rows ?? [], has_more: false }) },
      sessions: {},
    };
    this.customers = {};
  }
  (MockStripe as any).errors = { StripeError };
  (MockStripe as any).webhooks = { constructEvent };
  return { default: MockStripe };
});
vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const handler = (await import("#core/server/api/stripe/webhook.post")).default as (e: H3Event) => Promise<any>;
const { connectionKeysFrom, openCredentials, sealCredentials } = await import("#core/server/utils/connection-secrets");
const { fcCredentials, fcSealedOf } = await import("#core/server/connections/stripe-fc");

const fixture = (name: string): any => JSON.parse(readFileSync(resolve(__dirname, "../fixtures/stripe-fc", `${name}.json`), "utf8"));

const ORG = "11111111-1111-4111-8111-111111111111";
const KEY = randomBytes(32).toString("base64");
const KEYS = connectionKeysFrom(KEY);
const A = "fca_TestAccountA";
const B = "fca_TestAccountB";

let db: MemoryDirectus;
let rawBody: string;
let seq = 0;

const account = (id: string, over: Record<string, unknown> = {}) => ({ ...fixture("account.active"), id, rows: [], ...over });
const expecting = (id: string, day: string) =>
  account(id, { status_details: { active: { expected_deactivation_date: Date.parse(`${day}T12:00:00Z`) / 1000 } } });

/** A delivery of `kind` about `fca`, from the spike's event of the same shape. */
const deliver = async (kind: string, fca: string, opts: { id?: string; livemode?: boolean; object?: Record<string, unknown> } = {}) => {
  const base = fixture(`events/${kind === "reactivated" || kind === "expected_deactivation_date_updated" ? "upcoming_deactivation" : kind}`);
  rawBody = JSON.stringify({
    ...base,
    id: opts.id ?? `evt_${++seq}`,
    type: `financial_connections.account.${kind}`,
    livemode: opts.livemode ?? false,
    data: { object: { ...base.data.object, id: fca, metadata: { organization_id: "someone-else" }, ...opts.object } },
  });
  return handler({} as H3Event);
};

const connection = () => db.one("hoa_connections", "conn-1")!;
const bankAccount = (fca: string) => db.all("bank_accounts").find((r) => r.external_id === fca)!;
const ledger = () => db.all("stripe_webhook_events").at(-1)!;
const sealedAccounts = () => fcSealedOf(openCredentials(connection().secret, ORG, KEYS))!.accounts;

function seed(connectionOver: Record<string, unknown> = {}) {
  db = new MemoryDirectus({ ...LEDGER_UNIQUE, bank_accounts: ["external_id"], bank_transactions: ["external_id"] });
  db.seed("hoa_organizations", [{ id: ORG, name: "Lenox", payments_test_mode: true }]);
  db.seed("hoa_connections", [
    {
      id: "conn-1",
      organization: ORG,
      category: "bank_feed",
      provider: "stripe_fc",
      status: "active",
      secret: sealCredentials(fcCredentials({ mode: "test", customer: "cus_TestHolder0001", accounts: [A, B] }), ORG, KEYS).sealed,
      sync_cursor: null,
      ...connectionOver,
    },
  ]);
  db.seed("bank_accounts", [
    { id: "ba-a", organization: ORG, connection: "conn-1", external_id: A, status: "active" },
    { id: "ba-b", organization: ORG, connection: "conn-1", external_id: B, status: "active" },
  ]);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  fc.accounts = { [A]: account(A), [B]: account(B) };
  fc.calls.length = 0;
  fc.down = false;
  seed();
  constructEvent.mockImplementation((body: string) => JSON.parse(body));
  vi.stubGlobal("useRuntimeConfig", () => ({ stripeSecretKeyTest: "sk_test_x", stripeSecretKeyLive: "", connectionsSecretKey: KEY, public: {} }));
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("STRIPE_API_VERSION", "2024-11-20.acacia");
  vi.stubGlobal("getHeader", () => "t=1,v1=sig");
  vi.stubGlobal("readRawBody", async () => rawBody);
  vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets("whsec_x"));
  stubStripeModeGlobals();
  vi.stubGlobal("getTypedDirectus", () => db);
  vi.stubGlobal("openAutoSupportRequest", vi.fn(async () => null));
});
afterEach(() => vi.restoreAllMocks());

describe("financial_connections.account.*", () => {
  it("a platform event passes the account guard, and its community is the row's, not the metadata's", async () => {
    expect(await deliver("upcoming_deactivation", A)).toEqual({ received: true });
    expect(ledger()).toMatchObject({ status: "done", organization: ORG });
    expect(db.ops.some((o) => o.collection === "hoa_organizations")).toBe(false);
  });

  it("an Earnest account's event is ignored: nothing read at Stripe, nothing written", async () => {
    const before = JSON.stringify([db.all("hoa_connections"), db.all("bank_accounts")]);
    for (const kind of ["refreshed_transactions", "refreshed_balance", "deactivated", "disconnected"]) {
      expect(await deliver(kind, "fca_EarnestAccount")).toEqual({ received: true, ignored: "unknown_account" });
    }
    expect(ledger()).toMatchObject({ status: "ignored", reason: "unknown_account" });
    expect(fc.calls).toEqual([]);
    expect(JSON.stringify([db.all("hoa_connections"), db.all("bank_accounts")])).toBe(before);
  });

  it("an account no connection holds any more, an unhandled kind, a mode mismatch and a paused row are ignored", async () => {
    bankAccount(B).connection = null;
    expect(await deliver("deactivated", B)).toMatchObject({ ignored: "unknown_account" });
    expect(await deliver("created", A)).toMatchObject({ ignored: "not_handled" });
    seed({ secret: sealCredentials(fcCredentials({ mode: "live", customer: "cus_x", accounts: [A] }), ORG, KEYS).sealed });
    expect(await deliver("deactivated", A)).toMatchObject({ ignored: "mode_mismatch" });
    seed({ status: "paused" });
    expect(await deliver("reactivated", A)).toMatchObject({ ignored: "paused" });
    expect(connection().status).toBe("paused");
    expect(fc.calls).toEqual([]);
  });

  it("upcoming deactivation sets the earliest date and the row stays active", async () => {
    fc.accounts = { [A]: expecting(A, "2027-01-20"), [B]: expecting(B, "2027-01-12") };
    await deliver("upcoming_deactivation", A);
    expect(connection()).toMatchObject({ deactivates_on: "2027-01-12", status: "active" });
  });

  it("a replayed event is a duplicate and does nothing", async () => {
    fc.accounts[A] = expecting(A, "2027-01-12");
    await deliver("upcoming_deactivation", A, { id: "evt_same" });
    const calls = fc.calls.length;
    connection().deactivates_on = null;
    expect(await deliver("upcoming_deactivation", A, { id: "evt_same" })).toEqual({ received: true, duplicate: true });
    expect(fc.calls).toHaveLength(calls);
    expect(connection().deactivates_on).toBeNull();
  });

  it("deactivated fails the row once no account is active; a late copy after the bank came back changes nothing; reactivated clears the date and syncs", async () => {
    fc.accounts[A] = fixture("account.inactive");
    fc.accounts[A].id = A;
    await deliver("deactivated", A);
    // B still active: the row stays active and keeps syncing B (spec §5.2).
    expect(connection()).toMatchObject({ status: "active" });
    expect(sealedAccounts()).toEqual([A, B]);
    fc.accounts[B] = { ...fixture("account.inactive"), id: B };
    await deliver("deactivated", B);
    expect(connection()).toMatchObject({ status: "failing", last_error: expect.any(String) });
    fc.accounts[B] = account(B);

    fc.accounts[A] = account(A);
    connection().deactivates_on = "2027-01-12";
    await deliver("reactivated", A);
    expect(connection()).toMatchObject({ status: "active", last_error: null, deactivates_on: null, last_synced_at: expect.any(String), syncing_since: null });
    await deliver("deactivated", A);
    expect(connection().status).toBe("active");
  });

  it("one stopped account among active ones is kept in settings.stopped, and leaves it once active again", async () => {
    connection().settings = { clientKey: "k" };
    fc.accounts[A] = { ...fixture("account.inactive"), id: A };
    await deliver("deactivated", A);
    expect(connection()).toMatchObject({ status: "active", settings: { clientKey: "k", stopped: [A] } });
    expect(bankAccount(A).status).toBe("active");

    // Dropped from the sealed list, so a later event about B does not read it: it stays stopped.
    fc.accounts[A] = account(A, { status: "disconnected" });
    await deliver("disconnected", A);
    await deliver("upcoming_deactivation", B);
    expect(connection().settings.stopped).toEqual([A]);
    expect(sealedAccounts()).toEqual([B]);

    fc.accounts[B] = { ...fixture("account.inactive"), id: B };
    await deliver("deactivated", B);
    expect(connection().settings.stopped).toEqual([A, B]);
    fc.accounts[B] = account(B);
    await deliver("reactivated", B);
    expect(connection().settings.stopped).toEqual([A]);
  });

  it("disconnected: that account is marked and leaves the sealed list; the last one fails the row, which is kept", async () => {
    fc.accounts[A] = account(A, { status: "disconnected" });
    await deliver("disconnected", A);
    expect(bankAccount(A).status).toBe("disconnected");
    expect(bankAccount(B).status).toBe("active");
    expect(connection().status).toBe("active");
    expect(sealedAccounts()).toEqual([B]);

    fc.accounts[B] = account(B, { status: "disconnected" });
    await deliver("disconnected", B);
    expect(bankAccount(B).status).toBe("disconnected");
    expect(connection().status).toBe("failing");
    expect(db.all("bank_accounts")).toHaveLength(2);
  });

  it("refreshed_transactions that succeeded syncs through runSync; a failed refresh writes nothing", async () => {
    await deliver("refreshed_transactions", A, { object: { transaction_refresh: { id: "r1", status: "failed" } } });
    expect(connection().last_attempt_at).toBeUndefined();
    fc.accounts[A].rows = fixture("transactions.list").data.slice(0, 2).map((t: any) => ({ ...t, account: A }));
    await deliver("refreshed_transactions", A, { object: { transaction_refresh: { id: "r2", status: "succeeded" } } });
    expect(db.all("bank_transactions")).toHaveLength(2);
    expect(connection()).toMatchObject({ last_attempt_at: expect.any(String), syncing_since: null });
  });

  it("a sync the bank fails is answered 200 with the failure on the row", async () => {
    fc.down = true;
    expect(await deliver("refreshed_transactions", A, { object: { transaction_refresh: { id: "r", status: "succeeded" } } })).toEqual({ received: true });
    expect(connection().last_error).toEqual(expect.any(String));
    expect(connection().last_error).not.toContain("secret-ish");
    expect(ledger().status).toBe("done");
  });

  it("refreshed_balance stores the balance Stripe has now", async () => {
    await deliver("refreshed_balance", A);
    expect(bankAccount(A)).toMatchObject({ balance_current: 870, balance_available: 880, balance_at: new Date(1797537986 * 1000).toISOString() });
    expect(bankAccount(B).balance_current).toBeUndefined();
  });

  it("a status event Stripe can't be asked about fails, so Stripe sends it again", async () => {
    fc.down = true;
    await expect(deliver("deactivated", A, { id: "evt_retry" })).rejects.toMatchObject({ statusCode: 502 });
    expect(ledger().status).toBe("failed");
    fc.down = false;
    expect(await deliver("deactivated", A, { id: "evt_retry" })).toEqual({ received: true });
  });
});
