/**
 * The owner's processing fee through the Stripe webhook (docs/spec-payments-exact.md §2):
 * a $250 charge paid by card with a $7.50 fee is a $257.50 intent. The allocations
 * take $250, the fee is its own field, receipt and ledger name it, and a refund
 * returns it last. With PAYMENT_FEE_FIELDS off the fields are not written (they do
 * not exist on the instance until the script is applied) but the money still books right.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";
import { MemoryDirectus } from "./support/memory-directus";

const { constructEvent, retrieve } = vi.hoisted(() => ({ constructEvent: vi.fn(), retrieve: vi.fn() }));

vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any) {
    this.webhooks = { constructEvent };
    this.charges = { retrieve };
  }
  (MockStripe as any).errors = { StripeError };
  (MockStripe as any).webhooks = { constructEvent };
  return { default: MockStripe };
});
vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const handler = (await import("#core/server/api/stripe/webhook.post")).default as (e: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const REQUEST = "33333333-3333-4333-8333-333333333333";
const OPERATING = "fund-operating";

let db: MemoryDirectus;
let receipts: any[];
let rawBody: string;

const deliver = (event: object) => {
  rawBody = JSON.stringify(event);
  return handler({} as H3Event);
};

const intentEvent = (over: { fee?: number; absorbed?: number } = {}) => ({
  id: "evt_pi",
  type: "payment_intent.succeeded",
  data: {
    object: {
      id: "pi_fee",
      object: "payment_intent",
      amount: 25000 + (over.fee ?? 750),
      currency: "usd",
      customer: "cus_x",
      description: "November dues",
      metadata: {
        organization_id: ORG,
        member_id: MEMBER,
        payment_request_id: REQUEST,
        charge_ids: REQUEST,
        subtotal_cents: "25000",
        convenience_fee_cents: String(over.fee ?? 750),
        absorbed_fee_cents: String(over.absorbed ?? 0),
        fee_payer: "owner",
        hoaconnect_app: "hoaconnect",
      },
      payment_method_types: ["card"],
      receipt_email: "dana@example.com",
      application_fee_amount: 800,
      created: 1793800000,
    },
  },
});

const chargeEvent = (type: "charge.succeeded" | "charge.refunded", refunded = 0) => ({
  id: `evt_${type}_${refunded}`,
  type,
  data: {
    object: {
      id: "ch_fee",
      object: "charge",
      amount: 25750,
      amount_captured: 25750,
      amount_refunded: refunded,
      application_fee_amount: 800,
      balance_transaction: "txn_1",
      payment_intent: "pi_fee",
      payment_method_details: { type: "card", card: { last4: "4242" } },
      receipt_url: "https://pay.stripe.com/r",
      refunded: refunded >= 25750,
    },
  },
});

const txn = () => db.all("payment_transactions")[0]!;
const allocs = () => db.all("payment_allocations");
const ledger = (type: string) => db.all("org_audit_log", { event_type: { _eq: type } });
const sum = (kinds?: string[]) => allocs().filter((r) => !kinds || kinds.includes(r.kind)).reduce((s, r) => s + Math.round(r.amount * 100), 0);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db = new MemoryDirectus({ payment_transactions: ["stripe_payment_intent_id"], payment_allocations: ["dedupe_key"] });
  db.seed("hoa_organizations", [{ id: ORG, name: "Oak Court", stripe_connect_account_id: "acct_1", connect_onboarding_status: "active" }]);
  db.seed("hoa_members", [{ id: MEMBER, organization: ORG, first_name: "Dana", last_name: "Reyes", email: "dana@example.com", user: "user-dana" }]);
  db.seed("payment_requests", [
    { id: REQUEST, organization: ORG, title: "November dues", amount: 250, amount_paid: 0, amount_remaining: 250, status: "active", due_date: "2026-11-01", paid_at: null },
  ]);
  db.seed("finance_funds", [{ id: OPERATING, organization: ORG, name: "Operating", kind: "operating", status: "active" }]);
  receipts = [];
  retrieve.mockResolvedValue({ balance_transaction: { fee: 1025 } });
  constructEvent.mockImplementation((body: string) => JSON.parse(body));
  vi.stubGlobal("useRuntimeConfig", () => ({ stripeSecretKeyTest: "sk_test_x", stripeSecretKeyLive: "", public: {} }));
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("STRIPE_API_VERSION", "2024-11-20.acacia");
  vi.stubGlobal("getHeader", () => "t=1,v1=sig");
  vi.stubGlobal("readRawBody", async () => rawBody);
  vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets("whsec_x"));
  stubStripeModeGlobals();
  vi.stubGlobal("getTypedDirectus", () => db);
  vi.stubGlobal("closeWaiversOfPaidCharge", vi.fn(async () => 0));
  vi.stubGlobal("notifyPaymentReceived", async (_d: unknown, r: any) => {
    receipts.push(r);
    return true;
  });
  vi.stubGlobal("writeAuditEntry", async (entry: any) => (await db.request({ op: "createItem", collection: "org_audit_log", data: entry })).id);
});

afterEach(() => vi.unstubAllEnvs());

describe("a card payment with the owner's fee (fields applied)", () => {
  beforeEach(() => vi.stubEnv("PAYMENT_FEE_FIELDS", "1"));

  it("allocates the dues only: no credit line, the charge is paid, the fee is its own field", async () => {
    await deliver(intentEvent());
    await deliver(chargeEvent("charge.succeeded"));

    expect(allocs().filter((r) => r.kind === "credit")).toEqual([]);
    expect(allocs()).toEqual([expect.objectContaining({ payment_request: REQUEST, kind: "payment", amount: 250 })]);
    expect(db.one("payment_requests", REQUEST)).toMatchObject({ amount_paid: 250, status: "paid" });
    expect(txn()).toMatchObject({ amount: 257.5, convenience_fee: 7.5, absorbed_fee: 0, platform_fee: 8, stripe_fee: 10.25, stripe_payment_method: "card" });
    expect(txn()).not.toHaveProperty("processing_fee");
    expect(txn()).not.toHaveProperty("payment_method_type");
  });

  it("the receipt, and the ledger entry, show the fee as its own line", async () => {
    await deliver(intentEvent());
    expect(receipts).toEqual([expect.objectContaining({ amount: 257.5, feeCents: 750 })]);
    expect(ledger("payment_recorded")[0]).toMatchObject({
      summary: "Dana Reyes paid $257.50 toward November dues, including a $7.50 processing fee.",
      payload: expect.objectContaining({ amount: 257.5, processing_fee: 7.5 }),
    });
  });

  it("a community-absorbed fee writes absorbed_fee and allocates the whole payment", async () => {
    await deliver(intentEvent({ fee: 0, absorbed: 800 }));
    expect(txn()).toMatchObject({ amount: 250, convenience_fee: 0, absorbed_fee: 8 });
    expect(sum()).toBe(25000);
  });

  it("a refund returns the fee last: $100 takes $100 off the dues, the $7.50 fee is touched only after the dues are whole", async () => {
    await deliver(intentEvent());
    await deliver(chargeEvent("charge.succeeded"));
    await deliver(chargeEvent("charge.refunded", 10000));
    expect(sum(["refund"])).toBe(-10000);
    expect(ledger("payment_refunded")[0]!.payload).not.toHaveProperty("processing_fee_refunded");

    await deliver(chargeEvent("charge.refunded", 25750)); // the rest, fee included
    await deliver(chargeEvent("charge.refunded", 25750)); // replayed
    expect(sum(["refund"])).toBe(-25000); // never more than the dues
    expect(sum()).toBe(0);
    expect(txn()).toMatchObject({ status: "refunded", net_amount: 0 });
    const last = ledger("payment_refunded")[1]!;
    expect(last).toMatchObject({ summary: "$157.50 was refunded to Dana Reyes (November dues) — the payment in full, including the $7.50 processing fee." });
    expect(last.payload).toMatchObject({ amount: 157.5, processing_fee_refunded: 7.5 });
  });

  it("a refund that is only the fee reverses no allocation", async () => {
    await deliver(intentEvent());
    await deliver(chargeEvent("charge.succeeded"));
    await deliver(chargeEvent("charge.refunded", 25000));
    await deliver(chargeEvent("charge.refunded", 25750));
    expect(sum(["refund"])).toBe(-25000);
    expect(ledger("payment_refunded")).toHaveLength(2);
    expect(ledger("payment_refunded")[1]!.payload).toMatchObject({ amount: 7.5, processing_fee_refunded: 7.5 });
  });
});

describe("with PAYMENT_FEE_FIELDS off (the script is not applied)", () => {
  it("writes none of the new fields, yet still allocates the dues only and keeps the fee on the receipt", async () => {
    await deliver(intentEvent());
    await deliver(chargeEvent("charge.succeeded"));

    expect(allocs().filter((r) => r.kind === "credit")).toEqual([]);
    expect(sum()).toBe(25000);
    for (const f of ["convenience_fee", "absorbed_fee", "platform_fee", "stripe_fee", "processing_fee"]) expect(txn()).not.toHaveProperty(f);
    expect(txn()).toMatchObject({ amount: 257.5, stripe_payment_method: "card" });
    expect(retrieve).not.toHaveBeenCalled();
    expect(receipts[0]).toMatchObject({ feeCents: 750 });
  });
});
