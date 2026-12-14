/**
 * `account.external_account.*` on the Connect endpoint
 * (docs/spec-fund-routing.md §5, §9, package 6.2a): `payout_accounts` follows
 * Stripe — a new bank account is adopted, an update carries status, last 4,
 * bank name and the default (one default per community), a deletion marks the
 * row removed; cards and other communities' accounts are never touched.
 * Stripe is stubbed; Directus is the stateful in-memory double.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";
import { MemoryDirectus } from "./support/memory-directus";
import { LEDGER_UNIQUE } from "./support/webhook-ids";

const { constructEvent } = vi.hoisted(() => ({ constructEvent: vi.fn() }));

vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any) {
    this.webhooks = { constructEvent };
    this.accounts = {};
  }
  (MockStripe as any).errors = { StripeError };
  (MockStripe as any).webhooks = { constructEvent };
  return { default: MockStripe };
});
vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const handler = (await import("#core/server/api/stripe/webhook.post")).default as (e: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "11111111-1111-4111-8111-111111111112";
const ACCT = "acct_1Ext";
let db: MemoryDirectus;
let rawBody: string;
let seq = 0;

const bank = (over: Record<string, unknown> = {}) => ({
  id: "ba_2",
  object: "bank_account",
  account: ACCT,
  currency: "usd",
  last4: "6789",
  bank_name: "STRIPE TEST BANK",
  status: "new",
  default_for_currency: false,
  ...over,
});
const deliver = async (type: string, obj: Record<string, unknown>, account: string | null = ACCT) => {
  rawBody = JSON.stringify({ id: `evt_${++seq}`, type, livemode: false, account, data: { object: obj } });
  return handler({} as H3Event);
};
const rows = () => db.all("payout_accounts");

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  db = new MemoryDirectus({ payout_accounts: ["stripe_external_account_id"], ...LEDGER_UNIQUE });
  db.seed("hoa_organizations", [
    { id: ORG, name: "Lenox", stripe_connect_account_id: ACCT, payments_test_mode: true },
    { id: OTHER, name: "Elsewhere", stripe_connect_account_id: "acct_other", payments_test_mode: true },
  ]);
  db.seed("payout_accounts", [
    { id: "pa-def", organization: ORG, stripe_external_account_id: "ba_1", last4: "4321", bank_name: "Truist", is_default: true, status: "active", livemode: false },
  ]);
  constructEvent.mockImplementation((body: string) => JSON.parse(body));
  vi.stubGlobal("useRuntimeConfig", () => ({ stripeSecretKeyTest: "sk_test_x", stripeSecretKeyLive: "", public: {} }));
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("STRIPE_API_VERSION", "2024-11-20.acacia");
  vi.stubGlobal("getHeader", () => "t=1,v1=sig");
  vi.stubGlobal("readRawBody", async () => rawBody);
  vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets("whsec_x"));
  stubStripeModeGlobals();
  vi.stubGlobal("getTypedDirectus", () => db);
  vi.stubGlobal("openAutoSupportRequest", vi.fn(async () => null));
});

describe("account.external_account.*", () => {
  it("created: a bank account added in Stripe is adopted once", async () => {
    await deliver("account.external_account.created", bank());
    await deliver("account.external_account.created", bank());
    const mine = rows().filter((r) => r.stripe_external_account_id === "ba_2");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ organization: ORG, last4: "6789", bank_name: "STRIPE TEST BANK", is_default: false, status: "active", livemode: false });
  });

  it("updated: status, failure and the default follow Stripe; one default per community", async () => {
    await deliver("account.external_account.created", bank());
    await deliver("account.external_account.updated", bank({ status: "errored" }));
    expect(rows().find((r) => r.stripe_external_account_id === "ba_2")).toMatchObject({ status: "failing", failure_message: expect.any(String) });

    await deliver("account.external_account.updated", bank({ status: "verified", default_for_currency: true, bank_name: "Truist" }));
    expect(rows().find((r) => r.stripe_external_account_id === "ba_2")).toMatchObject({ status: "active", is_default: true, bank_name: "Truist", failure_message: null });
    expect(rows().find((r) => r.id === "pa-def")!.is_default).toBe(false);
  });

  it("a payout the bank refused stays failing when a later update still reads the bank as new (6.5)", async () => {
    await deliver("account.external_account.created", bank());
    const row = rows().find((r) => r.stripe_external_account_id === "ba_2")!;
    row.status = "failing";
    row.failure_message = "The bank account has been closed.";
    await deliver("account.external_account.updated", bank({ status: "new", default_for_currency: false, bank_name: "Truist" }));
    expect(rows().find((r) => r.stripe_external_account_id === "ba_2")).toMatchObject({ status: "failing", failure_message: "The bank account has been closed.", bank_name: "Truist" });
    // Stripe checking it again clears it.
    await deliver("account.external_account.updated", bank({ status: "validated" }));
    expect(rows().find((r) => r.stripe_external_account_id === "ba_2")).toMatchObject({ status: "active", failure_message: null });
  });

  it("deleted: the row is marked removed and kept; a later update does not bring it back", async () => {
    await deliver("account.external_account.created", bank());
    await deliver("account.external_account.deleted", bank());
    const row = rows().find((r) => r.stripe_external_account_id === "ba_2")!;
    expect(row).toMatchObject({ status: "removed", is_default: false, removed_at: expect.any(String) });
    await deliver("account.external_account.updated", bank({ status: "verified" }));
    expect(rows().find((r) => r.stripe_external_account_id === "ba_2")!.status).toBe("removed");
  });

  it("cards and unknown accounts are left alone", async () => {
    await deliver("account.external_account.created", { id: "card_1", object: "card", currency: "usd", last4: "4242" });
    await deliver("account.external_account.created", bank({ id: "ba_9" }), "acct_unknown");
    expect(rows().map((r) => r.stripe_external_account_id)).toEqual(["ba_1"]);
  });
});
