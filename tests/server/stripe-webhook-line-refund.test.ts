/**
 * In-app refunds in the Stripe webhook (package 4.4a, docs/spec-payments-desk.md
 * §6.4): a refund whose metadata names an approval is booked by its own lines
 * (`refund:<re_id>`) and fee, once, whatever else the charge's delta holds; a
 * refund that fails afterwards is booked back once. Same stateful harness as
 * stripe-webhook-replay.test.ts.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";
import { MemoryDirectus } from "./support/memory-directus";
import { LEDGER_UNIQUE } from "./support/webhook-ids";

const { constructEvent, chargesRetrieve, paymentMethodsRetrieve, refundsList } = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  chargesRetrieve: vi.fn(),
  paymentMethodsRetrieve: vi.fn(),
  refundsList: vi.fn(),
}));

vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any) {
    this.webhooks = { constructEvent };
    this.charges = { retrieve: chargesRetrieve };
    this.paymentMethods = { retrieve: paymentMethodsRetrieve };
    this.refunds = { list: refundsList };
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

const fixture = (name: string) => readFileSync(resolve(__dirname, "fixtures/stripe", name), "utf8");

let db: MemoryDirectus;
let receipts: any[];
let rawBody: string;

/** Deliver a fixture exactly as Stripe would: raw bytes in, `{ received: true }` out. */
const deliver = async (name: string) => {
  rawBody = fixture(name);
  return handler({} as H3Event);
};
/** Deliver an event built here (a fixture's shape with other figures). */
const deliverEvent = async (event: unknown) => {
  rawBody = JSON.stringify(event);
  return handler({} as H3Event);
};

const OPERATING = "fund-operating";
const txns = () => db.all("payment_transactions");
const allocs = () => db.all("payment_allocations");
/** Σ allocations in cents: the invariant is transaction amount − refunded. */
const allocSum = () => allocs().reduce((s, r) => s + Math.round(r.amount * 100), 0);
const request = () => db.one("payment_requests", REQUEST)!;
const ledger = (type?: string) => db.all("org_audit_log", type ? { event_type: { _eq: type } } : undefined);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  // As on the instance: the intent id is unique; dedupe_key once the operator
  // has run `pnpm create:funds-dedupe` (written only with FUNDS_DEDUPE_KEYS=1).
  db = new MemoryDirectus({ payment_transactions: ["stripe_payment_intent_id"], payment_allocations: ["dedupe_key"], ...LEDGER_UNIQUE });
  db.seed("hoa_organizations", [
    {
      id: ORG,
      name: "Oak Court",
      stripe_customer_id: "cus_Rorgfixture",
      stripe_connect_account_id: "acct_1Qfixture",
      connect_onboarding_status: "pending",
      subscription_status: "trial",
      trial_ends_at: "2026-11-20T00:00:00.000Z",
    },
  ]);
  db.seed("hoa_members", [
    { id: MEMBER, organization: ORG, first_name: "Dana", last_name: "Reyes", email: "dana@example.com", user: "user-dana" },
  ]);
  db.seed("payment_requests", [
    { id: REQUEST, organization: ORG, title: "November dues", amount: 250, amount_paid: 0, amount_remaining: 250, status: "active", due_date: "2026-11-01", paid_at: null },
  ]);
  db.seed("finance_funds", [{ id: OPERATING, organization: ORG, name: "Operating", kind: "operating", status: "active" }]);
  receipts = [];

  constructEvent.mockImplementation((body: string) => JSON.parse(body));
  vi.stubGlobal("useRuntimeConfig", () => ({ stripeSecretKeyTest: "sk_test_x", stripeSecretKeyLive: "", public: {} }));
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("STRIPE_API_VERSION", "2024-11-20.acacia");
  vi.stubGlobal("getHeader", () => "t=1,v1=sig");
  vi.stubGlobal("readRawBody", async () => rawBody);
  vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets("whsec_x"));
  stubStripeModeGlobals();
  vi.stubGlobal("getTypedDirectus", () => db);
  vi.stubGlobal("creditWallet", vi.fn());
  vi.stubGlobal("notifySubscriptionActivated", vi.fn(async () => true));
  vi.stubGlobal("openAutoSupportRequest", vi.fn(async () => null));
  // Waivers closing on payment are tests/server/money-waivers.test.ts's.
  vi.stubGlobal("closeWaiversOfPaidCharge", vi.fn(async () => 0));
  vi.stubGlobal("mapStripeStatus", () => ({ subscription_status: "active", status: "active" }));
  vi.stubGlobal("notifyPaymentOnItsWay", async () => true);
  vi.stubGlobal("notifyPaymentReceived", async (_d: unknown, r: any) => {
    receipts.push(r);
    return true;
  });
  // The real writer is one createItem on org_audit_log (+ a RAG index that is
  // a no-op without Voyage) — written to the same store.
  vi.stubGlobal("writeAuditEntry", async (entry: any) => (await db.request({ op: "createItem", collection: "org_audit_log", data: entry })).id);
});


vi.stubGlobal("notifyUsers", vi.fn(async () => ({ bell: 1, push: 0, email: 0 })));
vi.stubGlobal("paymentStaffUserIds", vi.fn(async () => ["user-treasurer"]));

const partial = () => JSON.parse(fixture("charge.refunded.partial.json"));
/** charge.refunded with Stripe's cumulative refunded amount. */
const refundedEvent = (amountRefunded: number, id = `evt_r_${amountRefunded}`) => {
  const e = partial();
  e.id = id;
  e.data.object.amount_refunded = amountRefunded;
  e.data.object.refunded = amountRefunded >= e.data.object.amount_captured;
  e.account = "acct_1Qfixture";
  return e;
};
const inAppRefund = (id: string, amount: number, lines: string, feeCents = 0, status = "succeeded") => ({
  id,
  object: "refund",
  amount,
  status,
  created: 1793900100,
  charge: "ch_3QfixtureDues",
  payment_intent: "pi_3QfixtureDues",
  metadata: { approval_id: "ap-1", organization_id: ORG, lines, fee_cents: String(feeCents), app: "hoaconnect" },
});

describe("an in-app refund, by line", () => {
  beforeEach(async () => {
    await deliver("payment_intent.succeeded.json");
    await deliver("charge.succeeded.json");
  });

  it("takes back the line it names, once; a dashboard refund after it comes off fee-last", async () => {
    refundsList.mockResolvedValue({ data: [inAppRefund("re_line", 10000, `${REQUEST}:10000`)] });
    await deliverEvent(refundedEvent(10000));
    await deliverEvent(refundedEvent(10000, "evt_again"));

    expect(refundsList).toHaveBeenCalledWith({ charge: "ch_3QfixtureDues", limit: 100 }, { stripeAccount: "acct_1Qfixture" });
    const back = allocs().filter((r) => r.kind === "refund");
    expect(back).toEqual([expect.objectContaining({ payment_request: REQUEST, amount: -100, refund_ref: "refund:re_line" })]);
    expect(txns()[0]).toMatchObject({ net_amount: 150, status: "succeeded", fee_refunded: 0, metadata: expect.objectContaining({ refunds_booked: ["re_line"] }) });
    expect(request()).toMatchObject({ amount_paid: 150, amount_remaining: 100 });
    expect(ledger("payment_refunded")).toHaveLength(1);

    // $50 more refunded in Stripe's dashboard (no metadata): the list still names only the in-app one.
    await deliverEvent(refundedEvent(15000));
    expect(allocs().filter((r) => r.kind === "refund").map((r) => [r.amount, r.refund_ref])).toEqual([
      [-100, "refund:re_line"],
      [-50, "ch_3QfixtureDues:15000"],
    ]);
    expect(txns()[0]).toMatchObject({ net_amount: 100 });
    expect(allocSum()).toBe(10000);
  });

  it("two deliveries at once book the refund and its ledger entry once (4.6)", async () => {
    vi.stubEnv("FUNDS_DEDUPE_KEYS", "1");
    refundsList.mockResolvedValue({ data: [inAppRefund("re_line", 10000, `${REQUEST}:10000`)] });
    await Promise.all([deliverEvent(refundedEvent(10000)), deliverEvent(refundedEvent(10000, "evt_twin"))]);
    expect(allocs().filter((r) => r.kind === "refund")).toHaveLength(1);
    expect(txns()[0]).toMatchObject({ net_amount: 150 });
    expect(ledger("payment_refunded")).toHaveLength(1);
    vi.unstubAllEnvs();
  });

  it("books a failed bank refund back once and tells the treasurer", async () => {
    refundsList.mockResolvedValue({ data: [inAppRefund("re_bank", 10000, `${REQUEST}:10000`)] });
    await deliverEvent(refundedEvent(10000));
    const failed = { id: "evt_fail", object: "event", type: "refund.failed", livemode: false, account: "acct_1Qfixture", data: { object: inAppRefund("re_bank", 10000, `${REQUEST}:10000`, 0, "failed") } };
    await deliverEvent(failed);
    await deliverEvent({ ...failed, id: "evt_fail_2", type: "charge.refund.updated" });

    expect(allocs().filter((r) => r.kind === "refund").map((r) => [r.amount, r.refund_ref])).toEqual([
      [-100, "refund:re_bank"],
      [100, "refund-failed:re_bank"],
    ]);
    expect(txns()[0]).toMatchObject({ net_amount: 250, status: "succeeded", metadata: expect.objectContaining({ refunds_failed: ["re_bank"] }) });
    expect(request()).toMatchObject({ amount_paid: 250, amount_remaining: 0, status: "paid" });
    expect(notifyUsers).toHaveBeenCalledTimes(1);
    expect((notifyUsers as any).mock.calls[0][0]).toMatchObject({ recipientUserIds: ["user-treasurer"], subject: "A refund did not go through" });
  });
});
