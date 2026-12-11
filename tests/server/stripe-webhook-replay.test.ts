/**
 * Stripe webhook REPLAY fixtures (Earnest parity round 3, Phase 9 §9.4).
 *
 * Each fixture under ./fixtures/stripe is a Stripe event as delivered: the raw
 * JSON body. The handler reads it as bytes, "verifies" it (constructEvent is
 * mocked to parse what it is given), and writes to a STATEFUL in-memory
 * Directus — so a redelivered event sees what the first delivery wrote. That is
 * the point: Stripe delivers at-least-once, and every assertion below is about
 * the ledger row and the money after a replay, not the status code.
 *
 * Covers payment_intent.succeeded (transaction + request credit + ledger row +
 * receipt), charge.succeeded, charge.refunded (partial, then full, each
 * replayed; out-of-order arrival), account.updated, and the subscription events
 * the org's status hangs on (an unpaid checkout must not move the org).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";
import { MemoryDirectus } from "./support/memory-directus";

const { constructEvent } = vi.hoisted(() => ({ constructEvent: vi.fn() }));

vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any) {
    this.webhooks = { constructEvent };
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

const OPERATING = "fund-operating";
const txns = () => db.all("payment_transactions");
const allocs = () => db.all("payment_allocations");
/** Σ allocations in cents: the invariant is transaction amount − refunded. */
const allocSum = () => allocs().reduce((s, r) => s + Math.round(r.amount * 100), 0);
const request = () => db.one("payment_requests", REQUEST)!;
const ledger = (type?: string) => db.all("org_audit_log", type ? { event_type: { _eq: type } } : undefined);
const org = () => db.one("hoa_organizations", ORG)!;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  // As on the instance: the intent id is unique; dedupe_key once the operator
  // has run `pnpm create:funds-dedupe` (written only with FUNDS_DEDUPE_KEYS=1).
  db = new MemoryDirectus({ payment_transactions: ["stripe_payment_intent_id"], payment_allocations: ["dedupe_key"] });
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
  vi.stubGlobal("notifyPaymentReceived", async (_d: unknown, r: any) => {
    receipts.push(r);
    return true;
  });
  // The real writer is one createItem on org_audit_log (+ a RAG index that is
  // a no-op without Voyage) — written to the same store.
  vi.stubGlobal("writeAuditEntry", async (entry: any) => (await db.request({ op: "createItem", collection: "org_audit_log", data: entry })).id);
});

describe("payment_intent.succeeded — replayed", () => {
  it("books one transaction, credits the charge once, writes one board-only ledger row, sends one receipt", async () => {
    expect(await deliver("payment_intent.succeeded.json")).toEqual({ received: true });
    expect(await deliver("payment_intent.succeeded.json")).toEqual({ received: true });
    expect(await deliver("payment_intent.succeeded.json")).toEqual({ received: true });

    expect(txns()).toHaveLength(1);
    expect(txns()[0]).toMatchObject({
      status: "succeeded",
      amount: 250,
      organization: ORG,
      member: MEMBER,
      payment_request: REQUEST,
      stripe_payment_intent_id: "pi_3QfixtureDues",
    });
    expect(request()).toMatchObject({ amount_paid: 250, amount_remaining: 0, status: "paid" });
    // One allocation row, written once across the three deliveries.
    expect(allocs()).toEqual([
      expect.objectContaining({ organization: ORG, transaction: txns()[0]!.id, payment_request: REQUEST, fund: OPERATING, member: MEMBER, kind: "payment", amount: 250 }),
    ]);

    const rows = ledger("payment_recorded");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      organization: ORG,
      visibility: "board",
      actor_user: "user-dana",
      actor_name: "Dana Reyes",
      summary: "Dana Reyes paid $250.00 toward November dues.",
      payload: expect.objectContaining({ amount: 250, currency: "USD", reference: "pi_3QfixtureDues", method: "card", transaction_id: txns()[0]!.id }),
    });
    // No card digits on the permanent record.
    expect(JSON.stringify(rows[0])).not.toContain("4242");
    expect(receipts).toHaveLength(1);
  });
});

describe("charge.succeeded", () => {
  it("stamps the charge on the booked transaction; a replay changes nothing", async () => {
    await deliver("payment_intent.succeeded.json");
    await deliver("charge.succeeded.json");
    const after = { ...txns()[0] };
    await deliver("charge.succeeded.json");

    expect(txns()[0]).toEqual(after);
    expect(after).toMatchObject({ stripe_charge_id: "ch_3QfixtureDues", last4: "4242", net_amount: 250 });
    // `processing_fee` is retired: nothing writes it any more (spec-payments-exact §2).
    expect(after).not.toHaveProperty("processing_fee");
  });
});

describe("charge.refunded — partial, then full, each replayed", () => {
  beforeEach(async () => {
    await deliver("payment_intent.succeeded.json");
    await deliver("charge.succeeded.json");
  });

  it("a $50 partial refund takes $50 back once — not the whole payment, not twice", async () => {
    await deliver("charge.refunded.partial.json");
    await deliver("charge.refunded.partial.json");

    expect(txns()[0]).toMatchObject({ status: "succeeded", net_amount: 200 });
    expect(request()).toMatchObject({ amount_paid: 200, amount_remaining: 50, status: "partially_paid" });
    const back = allocs().filter((r) => r.kind === "refund");
    expect(back).toEqual([expect.objectContaining({ payment_request: REQUEST, fund: OPERATING, amount: -50, refund_ref: "ch_3QfixtureDues:5000" })]);
    expect(allocSum()).toBe(20000);
    const refunds = ledger("payment_refunded");
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      visibility: "board",
      summary: "$50.00 was refunded to Dana Reyes (November dues) — part of the payment.",
      payload: expect.objectContaining({ amount: 50, fully_refunded: false, reference: "pi_3QfixtureDues" }),
    });
  });

  it("the full refund after it reverses only the remaining $200, and the charge goes back to owing (overdue)", async () => {
    await deliver("charge.refunded.partial.json");
    await deliver("charge.refunded.full.json");
    await deliver("charge.refunded.full.json");
    await deliver("charge.refunded.partial.json"); // a late redelivery of the first refund

    expect(txns()[0]).toMatchObject({ status: "refunded", net_amount: 0 });
    expect(allocs().filter((r) => r.kind === "refund").map((r) => r.amount)).toEqual([-50, -200]);
    expect(allocSum()).toBe(0);
    // Due Nov 1 and now unpaid: overdue — not "partially_paid" at $0, and no paid_at.
    expect(request()).toMatchObject({ amount_paid: 0, amount_remaining: 250, status: "overdue", paid_at: null });
    const refunds = ledger("payment_refunded").map((r) => [r.payload.amount, r.payload.fully_refunded]);
    expect(refunds).toEqual([
      [50, false],
      [200, true],
    ]);
    // The ledger reconciles: paid 250, refunded 50 + 200.
    expect(ledger("payment_recorded")[0]!.payload.amount).toBe(250);
  });

  it("the payment ledger row is never rewritten by a refund — corrections are new entries", async () => {
    const before = { ...ledger("payment_recorded")[0] };
    await deliver("charge.refunded.full.json");
    expect(ledger("payment_recorded")).toEqual([before]);
  });
});

describe("two deliveries at the same instant (FUNDS_DEDUPE_KEYS=1)", () => {
  beforeEach(() => vi.stubEnv("FUNDS_DEDUPE_KEYS", "1"));
  afterEach(() => vi.unstubAllEnvs());
  const creates = (op: string, collection: string) => db.ops.filter((o) => o.op === op && o.collection === collection).length;

  it("payment_intent.succeeded: the second is refused by the unique intent id and books nothing", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    rawBody = fixture("payment_intent.succeeded.json");
    expect(await Promise.all([handler({} as H3Event), handler({} as H3Event)])).toEqual([{ received: true }, { received: true }]);

    expect(creates("createItem", "payment_transactions")).toBe(2); // both passed the read
    expect(txns()).toHaveLength(1);
    expect(allocs()).toEqual([expect.objectContaining({ kind: "payment", amount: 250, dedupe_key: `pay:${txns()[0]!.id}:${REQUEST}` })]);
    expect(request()).toMatchObject({ amount_paid: 250, status: "paid" });
    expect(ledger("payment_recorded")).toHaveLength(1);
    expect(receipts).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
  });

  it("charge.refunded: one set of refund rows, the charge moved once, one net and one ledger entry", async () => {
    await deliver("payment_intent.succeeded.json");
    await deliver("charge.succeeded.json");
    rawBody = fixture("charge.refunded.partial.json");
    expect(await Promise.all([handler({} as H3Event), handler({} as H3Event)])).toEqual([{ received: true }, { received: true }]);

    // Both planned the reversal and tried to write it.
    expect(db.ops.filter((o) => o.op === "createItems" && o.collection === "payment_allocations" && o.data[0]?.kind === "refund")).toHaveLength(2);
    expect(allocs().filter((r) => r.kind === "refund")).toEqual([
      expect.objectContaining({ amount: -50, refund_ref: "ch_3QfixtureDues:5000", dedupe_key: `refund:ch_3QfixtureDues:5000:${REQUEST}` }),
    ]);
    expect(allocSum()).toBe(20000);
    expect(request()).toMatchObject({ amount_paid: 200, amount_remaining: 50, status: "partially_paid" });
    expect(txns()[0]).toMatchObject({ net_amount: 200 });
    expect(ledger("payment_refunded")).toHaveLength(1);
  });
});

describe("charge.refunded — a reversal that fails is retried, never doubled", () => {
  beforeEach(async () => {
    await deliver("payment_intent.succeeded.json");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  /** Fail the first write that matches, once. */
  const failOnce = (when: (op: any) => boolean) => {
    const real = db.request.bind(db);
    let failed = false;
    vi.spyOn(db, "request").mockImplementation(async (op: any) => {
      if (!failed && when(op)) {
        failed = true;
        throw new Error("Directus hiccup");
      }
      return real(op);
    });
  };

  it("the charge update fails: the webhook errors, the net stays, and Stripe's resend finishes the reversal once", async () => {
    failOnce((op) => op.op === "updateItem" && op.collection === "payment_requests");
    await expect(deliver("charge.refunded.partial.json")).rejects.toThrow("Directus hiccup");
    expect(txns()[0]!.net_amount ?? null).not.toBe(200);
    expect(request()).toMatchObject({ amount_paid: 250 });

    await deliver("charge.refunded.partial.json");
    await deliver("charge.refunded.partial.json");
    expect(allocs().filter((r) => r.kind === "refund").map((r) => r.amount)).toEqual([-50]);
    expect(request()).toMatchObject({ amount_paid: 200, amount_remaining: 50 });
    expect(txns()[0]).toMatchObject({ net_amount: 200 });
    expect(ledger("payment_refunded")).toHaveLength(1);
  });

  it("the transaction update fails after the charge moved: the resend writes the net and does not move the charge again", async () => {
    failOnce((op) => op.op === "updateItem" && op.collection === "payment_transactions");
    await expect(deliver("charge.refunded.partial.json")).rejects.toThrow("Directus hiccup");
    expect(request()).toMatchObject({ amount_paid: 200 });

    await deliver("charge.refunded.partial.json");
    expect(allocs().filter((r) => r.kind === "refund").map((r) => r.amount)).toEqual([-50]);
    expect(request()).toMatchObject({ amount_paid: 200, amount_remaining: 50 });
    expect(txns()[0]).toMatchObject({ net_amount: 200 });
    expect(allocSum()).toBe(20000);
  });

  it("a later refund after a failed one never takes the failed one's rows back a second time", async () => {
    failOnce((op) => op.op === "updateItem" && op.collection === "payment_requests");
    await expect(deliver("charge.refunded.partial.json")).rejects.toThrow("Directus hiccup");
    await deliver("charge.refunded.full.json");
    expect(allocs().filter((r) => r.kind === "refund").map((r) => r.amount)).toEqual([-50, -200]);
    expect(allocSum()).toBe(0);
    expect(txns()[0]).toMatchObject({ status: "refunded", net_amount: 0 });
  });
});

describe("charge.refunded — one payment that covered two charges", () => {
  // The owner's "Pay" button and autopay send every charge a payment covers in
  // metadata.charge_ids. A $500 payment settles November ($250, due Nov 1) and
  // December ($250, due Dec 1); the ids are listed newest first on purpose, so
  // the order comes from the due dates, not the metadata.
  const DECEMBER = "44444444-4444-4444-8444-444444444444";
  const december = () => db.one("payment_requests", DECEMBER)!;

  /** A fixture with its Stripe object edited, delivered as raw bytes. */
  const deliverEdited = async (name: string, edit: (o: any) => void) => {
    const event = JSON.parse(fixture(name));
    edit(event.data.object);
    rawBody = JSON.stringify(event);
    return handler({} as H3Event);
  };
  const refund = (refundedCents: number, full = false) =>
    deliverEdited(full ? "charge.refunded.full.json" : "charge.refunded.partial.json", (c) => {
      c.amount = c.amount_captured = 50000;
      c.amount_refunded = refundedCents;
      c.refunded = full;
    });

  beforeEach(async () => {
    db.seed("payment_requests", [
      { id: DECEMBER, organization: ORG, title: "December dues", amount: 250, amount_paid: 0, amount_remaining: 250, status: "active", due_date: "2026-12-01", paid_at: null },
    ]);
    await deliverEdited("payment_intent.succeeded.json", (pi) => {
      pi.amount = pi.amount_received = 50000;
      pi.description = "November and December dues";
      pi.metadata = { organization_id: ORG, member_id: MEMBER, charge_ids: `${DECEMBER},${REQUEST}` };
    });
    await deliverEdited("charge.succeeded.json", (c) => {
      c.amount = c.amount_captured = 50000;
    });
  });

  it("the payment settled both charges, one allocation row each", () => {
    expect(request()).toMatchObject({ amount_paid: 250, status: "paid" });
    expect(december()).toMatchObject({ amount_paid: 250, status: "paid" });
    expect(allocs().map((r) => [r.kind, r.payment_request, r.amount])).toEqual([
      ["payment", REQUEST, 250],
      ["payment", DECEMBER, 250],
    ]);
  });

  it("a $100 partial refund comes off the newest charge only, once", async () => {
    await refund(10000);
    await refund(10000);

    expect(txns()[0]).toMatchObject({ status: "succeeded", net_amount: 400 });
    expect(december()).toMatchObject({ amount_paid: 150, amount_remaining: 100, status: "partially_paid" });
    expect(request()).toMatchObject({ amount_paid: 250, status: "paid" });
    expect(ledger("payment_refunded").map((r) => r.payload.amount)).toEqual([100]);
  });

  it("the full refund after it unwinds the rest across both charges, newest first; replays change nothing", async () => {
    await refund(10000);
    await refund(50000, true);
    await refund(50000, true);
    await refund(10000); // a late redelivery of the first refund

    expect(txns()[0]).toMatchObject({ status: "refunded", net_amount: 0 });
    expect(december()).toMatchObject({ amount_paid: 0, amount_remaining: 250, paid_at: null });
    // Due Nov 1 and now unpaid: overdue again.
    expect(request()).toMatchObject({ amount_paid: 0, amount_remaining: 250, status: "overdue", paid_at: null });
    expect(ledger("payment_refunded").map((r) => [r.payload.amount, r.payload.fully_refunded])).toEqual([
      [100, false],
      [400, true],
    ]);
    // Newest first: December gives back 100, then its 150, then November its 250.
    expect(allocs().filter((r) => r.kind === "refund").map((r) => [r.payment_request, r.amount])).toEqual([
      [DECEMBER, -100],
      [DECEMBER, -150],
      [REQUEST, -250],
    ]);
    expect(allocSum()).toBe(0);
  });

  it("a refund that reaches into the older charge takes the newest down to zero first", async () => {
    await refund(30000);

    expect(december()).toMatchObject({ amount_paid: 0 });
    expect(request()).toMatchObject({ amount_paid: 200, amount_remaining: 50, status: "partially_paid" });
  });
});

describe("payment_intent.succeeded — overpayment and another community's charge", () => {
  const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
  const THEIRS = "55555555-5555-4555-8555-555555555555";
  const deliverEdited = async (name: string, edit: (o: any) => void) => {
    const event = JSON.parse(fixture(name));
    edit(event.data.object);
    rawBody = JSON.stringify(event);
    return handler({} as H3Event);
  };
  const pay = (cents: number, ids: string) =>
    deliverEdited("payment_intent.succeeded.json", (pi) => {
      pi.amount = pi.amount_received = cents;
      pi.metadata = { organization_id: ORG, member_id: MEMBER, charge_ids: ids };
    });

  beforeEach(() => {
    db.seed("payment_requests", [
      { id: THEIRS, organization: OTHER_ORG, title: "Their dues", amount: 250, amount_paid: 0, amount_remaining: 250, status: "active", due_date: "2026-10-01", paid_at: null },
    ]);
  });

  it("never credits a charge id from another community: the money is this member's credit", async () => {
    await pay(25000, `${THEIRS}`);
    await pay(25000, `${THEIRS}`);

    expect(db.one("payment_requests", THEIRS)).toMatchObject({ amount_paid: 0, status: "active" });
    expect(allocs()).toEqual([expect.objectContaining({ kind: "credit", payment_request: null, fund: OPERATING, amount: 250 })]);
  });

  it("an overpayment pays the charge to its amount and books the rest as credit; a refund takes the credit first", async () => {
    await pay(30000, `${REQUEST},${THEIRS}`);
    expect(request()).toMatchObject({ amount_paid: 250, amount_remaining: 0, status: "paid" });
    expect(allocs().map((r) => [r.kind, r.payment_request, r.amount])).toEqual([
      ["payment", REQUEST, 250],
      ["credit", null, 50],
    ]);

    await deliverEdited("charge.refunded.partial.json", (c) => {
      c.amount = c.amount_captured = 30000;
      c.amount_refunded = 7000;
      c.refunded = false;
    });
    expect(allocs().filter((r) => r.kind === "refund").map((r) => [r.payment_request, r.amount])).toEqual([
      [null, -50],
      [REQUEST, -20],
    ]);
    expect(request()).toMatchObject({ amount_paid: 230, status: "partially_paid" });
    expect(allocSum()).toBe(23000);
  });

  it("creates the operating fund for a community that has none yet, once", async () => {
    db.rows.set("finance_funds", []);
    await pay(25000, REQUEST);
    await pay(25000, REQUEST);
    const funds = db.all("finance_funds").filter((f) => f.kind === "operating");
    expect(funds).toEqual([expect.objectContaining({ organization: ORG, kind: "operating", name: "Operating" })]);
    expect(db.all("finance_funds").map((f) => f.name).sort()).toEqual(["Operating", "Reserve"]);
    expect(allocs()).toEqual([expect.objectContaining({ fund: funds[0]!.id, payment_request: REQUEST })]);
  });
});

describe("charge.refunded — out of order", () => {
  it("a refund processed before charge.succeeded still finds the payment by its PaymentIntent", async () => {
    await deliver("payment_intent.succeeded.json");
    await deliver("charge.refunded.full.json");

    expect(txns()[0]).toMatchObject({ status: "refunded", net_amount: 0, stripe_charge_id: "ch_3QfixtureDues" });
    expect(request()).toMatchObject({ amount_paid: 0 });
    expect(ledger("payment_refunded")).toHaveLength(1);
  });

  it("a late charge.succeeded does not put the gross back — so a refund replay after it is still a no-op", async () => {
    await deliver("payment_intent.succeeded.json");
    await deliver("charge.refunded.partial.json");
    await deliver("charge.succeeded.json");
    await deliver("charge.refunded.partial.json");

    expect(txns()[0]).toMatchObject({ net_amount: 200 });
    expect(request()).toMatchObject({ amount_paid: 200 });
    expect(ledger("payment_refunded")).toHaveLength(1);
  });

  it("a refund for a payment never booked writes nothing", async () => {
    await deliver("charge.refunded.full.json");
    expect(txns()).toHaveLength(0);
    expect(ledger()).toHaveLength(0);
    expect(request()).toMatchObject({ amount_paid: 0, status: "active" });
  });
});

describe("account.updated", () => {
  it("activates the org's Connect account; a replay leaves it exactly so", async () => {
    await deliver("account.updated.json");
    const after = { ...org() };
    await deliver("account.updated.json");

    expect(after).toMatchObject({ connect_onboarding_status: "active", connect_charges_enabled: true, connect_payouts_enabled: true });
    expect(org()).toEqual(after);
  });
});

describe("customer.subscription.* — the org's own subscription", () => {
  it("an unpaid checkout (incomplete) leaves a trial org on its trial", async () => {
    await deliver("customer.subscription.created.incomplete.json");
    expect(org()).toMatchObject({ subscription_status: "trial" });
    expect(org().stripe_subscription_id).toBeUndefined();
  });

  it("payment makes it active and records the subscription; a replay is identical", async () => {
    await deliver("customer.subscription.created.incomplete.json");
    await deliver("customer.subscription.updated.active.json");
    const after = { ...org() };
    await deliver("customer.subscription.updated.active.json");

    expect(after).toMatchObject({ subscription_status: "active", stripe_subscription_id: "sub_1Qfixture", billing_cycle: "monthly" });
    expect(org()).toEqual(after);
  });

  it("an abandoned checkout expiring (incomplete_expired) does not expire the org", async () => {
    await deliver("customer.subscription.updated.active.json");
    await deliver("customer.subscription.updated.incomplete_expired.json");
    expect(org()).toMatchObject({ subscription_status: "active", stripe_subscription_id: "sub_1Qfixture" });
  });
});

describe("payment_intent.succeeded — the allocation write fails (review finding 8)", () => {
  it("the webhook errors so Stripe resends, and the resend finishes the booking once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = db.request.bind(db);
    let failed = false;
    vi.spyOn(db, "request").mockImplementation(async (op: any) => {
      if (!failed && op.op === "createItems" && op.collection === "payment_allocations") {
        failed = true;
        throw new Error("Directus hiccup");
      }
      return real(op);
    });
    await expect(deliver("payment_intent.succeeded.json")).rejects.toThrow("Directus hiccup");
    expect(txns()).toHaveLength(1);
    expect(request()).toMatchObject({ amount_paid: 0 });
    expect(ledger("payment_recorded")).toHaveLength(0);

    expect(await deliver("payment_intent.succeeded.json")).toEqual({ received: true });
    expect(await deliver("payment_intent.succeeded.json")).toEqual({ received: true });
    expect(txns()).toHaveLength(1);
    expect(request()).toMatchObject({ amount_paid: 250, status: "paid" });
    expect(allocs()).toEqual([expect.objectContaining({ kind: "payment", payment_request: REQUEST, amount: 250 })]);
    expect(ledger("payment_recorded")).toHaveLength(1);
    expect(receipts).toHaveLength(1);
  });
});

describe("charge.refunded — a payment booked before allocations (review finding 1)", () => {
  it("the refund still reopens the charge it paid", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    Object.assign(request(), { amount_paid: 250, amount_remaining: 0, status: "paid", paid_at: "2026-11-02T00:00:00Z" });
    db.seed("payment_transactions", [
      { id: "tx-legacy", organization: ORG, member: MEMBER, payment_request: REQUEST, amount: 250, net_amount: 250, status: "succeeded", stripe_payment_intent_id: "pi_3QfixtureDues", stripe_charge_id: "ch_3QfixtureDues", date_created: "2026-11-02T00:00:00Z" },
    ]);
    await deliver("charge.refunded.partial.json");
    expect(request()).toMatchObject({ amount_paid: 200, amount_remaining: 50 });
    expect(txns()[0]).toMatchObject({ net_amount: 200 });
    expect(allocSum()).toBe(20000);

    await deliver("charge.refunded.full.json");
    expect(request()).toMatchObject({ amount_paid: 0, amount_remaining: 250 });
    expect(allocSum()).toBe(0);
  });
});
