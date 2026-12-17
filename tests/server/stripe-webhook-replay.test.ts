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
import { ID_MODES, LEDGER_UNIQUE, deliverChecked, stampEventId, type IdMode } from "./support/webhook-ids";

const { constructEvent, chargesRetrieve, paymentMethodsRetrieve } = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  chargesRetrieve: vi.fn(),
  paymentMethodsRetrieve: vi.fn(),
}));

vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any) {
    this.webhooks = { constructEvent };
    // The subscription as Stripe has it now: the event's own.
    this.subscriptions = { retrieve: async () => constructEvent.mock.results.at(-1)!.value.data.object };
    this.charges = { retrieve: chargesRetrieve };
    this.paymentMethods = { retrieve: paymentMethodsRetrieve };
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
/** How each delivery's event id is made (spec-pay-link §7.3); "new event id" unless a block says otherwise. */
let idMode: IdMode;

/** Deliver a fixture exactly as Stripe would: raw bytes in, `{ received: true }` out. */
const deliver = async (name: string) => {
  rawBody = fixture(name);
  return deliverChecked(() => handler({} as H3Event), {
    ops: () => db.ops,
    stripeCalls: () => chargesRetrieve.mock.calls.length + paymentMethodsRetrieve.mock.calls.length,
  });
};
/** Each replayed block runs with the same event id and with a new one. */
const eachIdMode = (title: string, body: () => void) =>
  describe.each(ID_MODES)(`${title} (%s)`, (mode) => {
    beforeEach(() => {
      idMode = mode;
    });
    body();
  });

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
  db = new MemoryDirectus({ payment_transactions: ["stripe_payment_intent_id"], payment_allocations: ["dedupe_key"], ...LEDGER_UNIQUE });
  idMode = "new event id";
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
  vi.stubGlobal("readRawBody", async () => stampEventId(rawBody, idMode));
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

eachIdMode("payment_intent.succeeded — replayed", () => {
  it("books one transaction, credits the charge once, writes one board-only ledger row, sends one receipt", async () => {
    expect(await deliver("payment_intent.succeeded.json")).toEqual({ received: true });
    const again = idMode === "same event id" ? { received: true, duplicate: true } : { received: true };
    expect(await deliver("payment_intent.succeeded.json")).toEqual(again);
    expect(await deliver("payment_intent.succeeded.json")).toEqual(again);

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

eachIdMode("charge.succeeded", () => {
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

eachIdMode("charge.refunded — partial, then full, each replayed", () => {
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

eachIdMode("charge.refunded — out of order", () => {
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

eachIdMode("account.updated", () => {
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

// ── Direct charges (docs/spec-payments-owner.md §3.1, D-1) ──────────────────
// Every owner payment is now charged on the community's connected account:
// its events reach the Connect endpoint with `event.account` set. Each event
// type books exactly as before, replayed.
describe("direct charges: every event with `account` set (D-1)", () => {
  const ACCT = "acct_1Qfixture";
  const BANK_PI = "pi_3QfixtureBank";
  let returned: any[];
  let disputed: any[];
  let told: any[];

  /** A fixture as the Connect endpoint delivers it, optionally edited. */
  const direct = (name: string, edit?: (obj: any, ev: any) => void) => {
    const ev = JSON.parse(fixture(name));
    ev.account = ACCT;
    edit?.(ev.data.object, ev);
    return JSON.stringify(ev);
  };
  const send = async (raw: string, times = 2) => {
    for (let i = 0; i < times; i++) {
      rawBody = raw;
      expect(await handler({} as H3Event)).toEqual({ received: true });
    }
  };
  const tx = () => txns()[0]!;

  beforeEach(() => {
    vi.stubEnv("PAYMENT_FEE_FIELDS", "1");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    returned = [];
    disputed = [];
    told = [];
    Object.assign(db.one("hoa_organizations", ORG)!, { payments_test_mode: true, connect_charges_enabled: true });
    Object.assign(db.one("payment_requests", REQUEST)!, { member: MEMBER, request_type: "monthly_dues" });
    vi.stubGlobal("notifyPaymentReturned", async (_d: unknown, r: any) => (returned.push(r), true));
    vi.stubGlobal("notifyPaymentDisputed", async (_d: unknown, r: any) => (disputed.push(r), true));
    vi.stubGlobal("paymentStaffUserIds", async () => ["user-treasurer"]);
    vi.stubGlobal("notifyUsers", async (n: any) => (told.push(n), n.recipientUserIds.length));
    paymentMethodsRetrieve.mockImplementation(async (id: string, _p: unknown, o: any) => {
      if (o?.stripeAccount !== ACCT) throw Object.assign(new Error("No such PaymentMethod"), { code: "resource_missing" });
      return id.startsWith("pm_bank")
        ? { id, type: "us_bank_account", us_bank_account: { bank_name: "STRIPE TEST BANK", last4: "6789" } }
        : { id, type: "card", card: { brand: "visa", last4: "4242", funding: "credit" } };
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("card: payment_intent.succeeded books once; charge.succeeded stores Stripe's cost alone, read on the connected account", async () => {
    await send(direct("payment_intent.succeeded.json"));
    expect(txns()).toHaveLength(1);
    expect(request()).toMatchObject({ amount_paid: 250, status: "paid" });
    expect(allocSum()).toBe(25000);

    // The whole fee is $10.53, which on a direct charge includes the $0.98 application fee.
    chargesRetrieve.mockResolvedValue({
      id: "ch_3QfixtureDues",
      balance_transaction: {
        fee: 1053,
        fee_details: [
          { type: "stripe_fee", amount: 755 },
          { type: "application_fee", amount: 98 },
          { type: "tax", amount: 200 },
        ],
      },
    });
    await send(direct("charge.succeeded.json", (c) => (c.application_fee_amount = 98)));
    expect(chargesRetrieve).toHaveBeenCalledWith("ch_3QfixtureDues", { expand: ["balance_transaction"] }, { stripeAccount: ACCT });
    expect(tx()).toMatchObject({ stripe_charge_id: "ch_3QfixtureDues", stripe_fee: 9.55, platform_fee: 0.98 });
  });

  it.each([
    ["card", "payment_intent.succeeded.json", "charge.succeeded.json"],
    ["bank", "payment_intent.succeeded.bank.json", "charge.succeeded.bank.json"],
  ])("%s: charge.succeeded stores the balance transaction id and its UTC day; a replay writes nothing new", async (_kind, booked, charged) => {
    await send(direct(booked));
    chargesRetrieve.mockImplementation(async (id: string) => ({
      id,
      balance_transaction: { id: "txn_1", available_on: Date.parse("2026-11-09T00:00:00Z") / 1000, fee: 755, fee_details: [{ type: "stripe_fee", amount: 755 }] },
    }));
    await send(direct(charged), 1);
    expect(tx()).toMatchObject({ stripe_fee: 7.55, balance_transaction: "txn_1", available_on: "2026-11-09" });
    const before = structuredClone({ txns: txns(), allocs: allocs() });
    await send(direct(charged));
    expect({ txns: txns(), allocs: allocs() }).toEqual(before);
  });

  it("card: charge.succeeded before the booking — payment_intent.succeeded still writes the charge and Stripe's cost", async () => {
    const charge = JSON.parse(direct("charge.succeeded.json", (c) => (c.application_fee_amount = 98))).data.object;
    await send(direct("charge.succeeded.json", (c) => (c.application_fee_amount = 98)));
    expect(txns()).toHaveLength(0);

    chargesRetrieve.mockResolvedValue({
      ...charge,
      balance_transaction: { fee: 853, fee_details: [{ type: "stripe_fee", amount: 755 }, { type: "application_fee", amount: 98 }] },
    });
    await send(direct("payment_intent.succeeded.json"));
    expect(chargesRetrieve).toHaveBeenCalledWith("ch_3QfixtureDues", { expand: ["balance_transaction"] }, { stripeAccount: ACCT });
    expect(txns()).toHaveLength(1);
    expect(tx()).toMatchObject({ stripe_charge_id: "ch_3QfixtureDues", stripe_fee: 7.55, platform_fee: 0.98 });
    expect(allocSum()).toBe(25000);
  });

  it("bank: processing is pending and books nothing; succeeded books it once", async () => {
    await send(direct("payment_intent.processing.bank.json"));
    expect(tx()).toMatchObject({ status: "pending", stripe_payment_intent_id: BANK_PI });
    expect(allocs()).toHaveLength(0);
    await send(direct("payment_intent.succeeded.bank.json"));
    expect(txns()).toHaveLength(1);
    expect(tx()).toMatchObject({ status: "succeeded", convenience_fee: 3 });
    expect(allocSum()).toBe(25000);
    expect(request()).toMatchObject({ amount_paid: 250, status: "paid" });
  });

  it("bank failed while clearing: the pending row fails once, the owner is told once", async () => {
    await send(direct("payment_intent.processing.bank.json"));
    await send(direct("payment_intent.payment_failed.bank.json"));
    expect(tx().status).toBe("failed");
    expect(allocs()).toHaveLength(0);
    expect(returned).toHaveLength(1);
  });

  it("ACH return as a dispute: what was booked is taken back once", async () => {
    await send(direct("payment_intent.processing.bank.json"));
    await send(direct("payment_intent.succeeded.bank.json"));
    await send(direct("charge.dispute.created.ach-return.json"));
    expect(tx()).toMatchObject({ status: "failed", disputed: "lost" });
    expect(allocSum()).toBe(0);
    expect(request()).toMatchObject({ amount_paid: 0 });
    expect(returned).toHaveLength(1);
  });

  it("dispute closed lost: the disputed amount leaves the books once", async () => {
    await send(direct("payment_intent.processing.bank.json"));
    await send(direct("payment_intent.succeeded.bank.json"));
    await send(direct("charge.dispute.created.json"));
    expect(tx().disputed).toBe("open");
    await send(direct("charge.dispute.closed.lost.json"));
    expect(tx()).toMatchObject({ disputed: "lost", net_amount: 0, status: "refunded" });
    expect(allocSum()).toBe(0);
    expect(disputed.map((d) => d.stage)).toEqual(["open", "lost"]);
  });

  it("dispute closed won: books nothing", async () => {
    await send(direct("payment_intent.processing.bank.json"));
    await send(direct("payment_intent.succeeded.bank.json"));
    await send(direct("charge.dispute.created.json"));
    await send(direct("charge.dispute.closed.won.json"));
    expect(tx().disputed).toBe("won");
    expect(allocSum()).toBe(25000);
  });

  it("charge.refunded from the dashboard, with no metadata of ours: the account names the community", async () => {
    await send(direct("payment_intent.succeeded.json"));
    await send(direct("charge.refunded.partial.json", (c) => delete c.metadata));
    expect(tx()).toMatchObject({ net_amount: 200 });
    expect(allocSum()).toBe(20000);
    expect(request()).toMatchObject({ amount_paid: 200 });
  });

  it("a payment covering more charges than one metadata value holds books them all", async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `${String(i).padStart(8, "0")}-bbbb-4bbb-8bbb-bbbbbbbbbbbb`);
    db.seed(
      "payment_requests",
      ids.map((id, i) => ({ id, organization: ORG, member: MEMBER, title: `Dues ${i}`, amount: 10, amount_paid: 0, amount_remaining: 10, status: "active", due_date: `2026-10-${String(i + 1).padStart(2, "0")}`, request_type: "monthly_dues" })),
    );
    const { chargeIdsMetadata } = await import("#core/shared/billing/charge-detail");
    const md = chargeIdsMetadata(ids);
    expect(Object.keys(md).length).toBeGreaterThan(1);
    await send(
      direct("payment_intent.succeeded.json", (pi) => {
        pi.amount = 20000;
        pi.metadata = { organization_id: ORG, member_id: MEMBER, payment_request_id: "", ...md, subtotal_cents: "20000", convenience_fee_cents: "0", quote_version: "1" };
      }),
    );
    expect(allocs().filter((a) => a.kind === "payment")).toHaveLength(20);
    expect(allocs().filter((a) => a.kind === "credit")).toHaveLength(0);
    expect(tx().metadata.charge_ids).toBe(ids.join(","));
    expect(tx().metadata.charge_ids_2).toBeUndefined();
  });

  describe("\"Use this next time\" (§3.2)", () => {
    const saving = (name: string, pm = "pm_card_1") =>
      direct(name, (pi) => {
        pi.setup_future_usage = "off_session";
        pi.payment_method = pm;
        pi.customer = "cus_member";
      });
    const methods = () => db.all("payment_methods");

    it("saves the method once on succeeded replayed twice", async () => {
      await send(saving("payment_intent.succeeded.json"));
      expect(methods()).toEqual([
        expect.objectContaining({
          organization: ORG,
          member: MEMBER,
          stripe_customer_id: "cus_member",
          stripe_payment_method_id: "pm_card_1",
          type: "card",
          brand: "visa",
          last4: "4242",
          status: "active",
          is_autopay: false,
          sort: 1,
        }),
      ]);
    });

    it("a bank saved at processing is not saved again at succeeded", async () => {
      await send(saving("payment_intent.processing.bank.json", "pm_bank_1"));
      await send(saving("payment_intent.succeeded.bank.json", "pm_bank_1"));
      expect(methods()).toHaveLength(1);
      expect(methods()[0]).toMatchObject({ type: "us_bank_account", brand: "STRIPE TEST BANK", last4: "6789" });
    });

    it("a representative's payment saves to the representative, not the owner", async () => {
      await send(
        direct("payment_intent.succeeded.json", (pi) => {
          pi.setup_future_usage = "off_session";
          pi.payment_method = "pm_card_rep";
          pi.customer = "cus_rep";
          pi.metadata.paid_by_member_id = "rep-member";
        }),
      );
      expect(methods()[0]).toMatchObject({ member: "rep-member", stripe_customer_id: "cus_rep" });
    });

    it("a sixth method disables the least recently used one autopay does not use", async () => {
      db.seed(
        "payment_methods",
        [1, 2, 3, 4, 5].map((n) => ({
          id: `m${n}`,
          organization: ORG,
          member: MEMBER,
          stripe_payment_method_id: `pm_old_${n}`,
          status: "active",
          is_autopay: n === 1,
          sort: n,
          date_updated: `2026-0${n}-01T00:00:00Z`,
        })),
      );
      await send(saving("payment_intent.succeeded.json", "pm_card_6"));
      const by = (id: string) => db.one("payment_methods", id)!;
      expect(by("m1").status).toBe("active"); // the autopay one, oldest of all
      expect(by("m2").status).toBe("disabled");
      expect(methods().filter((m) => m.status === "active")).toHaveLength(5);
      expect(methods().find((m) => m.stripe_payment_method_id === "pm_card_6")).toMatchObject({ sort: 6 });
    });

    it("nothing is saved without setup_future_usage, nor from a charge that is not direct", async () => {
      await send(direct("payment_intent.succeeded.json", (pi) => ((pi.payment_method = "pm_card_1"), (pi.customer = "cus_member"))));
      // Not a direct charge (no `account`): a dues payment on the platform is refused (D-121).
      const platform = JSON.parse(fixture("payment_intent.succeeded.json").replace('"customer": "cus_Rfixture"', '"customer": "cus_x", "setup_future_usage": "off_session", "payment_method": "pm_card_2"'));
      delete platform.account;
      rawBody = JSON.stringify(platform);
      expect(await handler({} as H3Event)).toEqual({ received: true, refused: "platform_dues" });
      expect(methods()).toHaveLength(0);
    });
  });

  it("a card fee on a debit card is marked fee_on_debit and the treasurer told once", async () => {
    await send(
      direct("payment_intent.succeeded.json", (pi) => {
        pi.amount = 25750;
        pi.metadata = { ...pi.metadata, subtotal_cents: "25000", convenience_fee_cents: "750", quote_version: "1" };
      }),
    );
    chargesRetrieve.mockResolvedValue({ id: "ch_3QfixtureDues", balance_transaction: { fee: 777, fee_details: [{ type: "stripe_fee", amount: 777 }] } });
    await send(
      direct("charge.succeeded.json", (c) => {
        c.amount = 25750;
        c.amount_captured = 25750;
        c.payment_method_details.card.funding = "debit";
      }),
    );
    // The brand is kept for the receipt when the card was not saved (2.6).
    expect(tx().metadata).toMatchObject({ fee_on_debit: "1", method_brand: "visa" });
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ recipientUserIds: ["user-treasurer"], subject: "Refund a card fee" });
    expect(told[0].message).toContain("refund $7.50 to Dana Reyes");
  });
});

// ── Preview equals booking (spec §2.8.2, D-60) ──────────────────────────────
describe("preview equals booking: the webhook books the quote's lines (D-60)", () => {
  const A = "aaaaaaaa-0000-4000-8000-00000000000a";
  const B = "bbbbbbbb-0000-4000-8000-00000000000b";
  const C = "cccccccc-0000-4000-8000-00000000000c";
  const RESERVE = "fund-reserve";

  const seedMember = (order: string) => {
    Object.assign(db.one("hoa_organizations", ORG)!, { allocation_order: order, payments_test_mode: true, connect_charges_enabled: true });
    Object.assign(db.one("payment_requests", REQUEST)!, { status: "paid", amount_paid: 250, amount_remaining: 0 });
    db.seed("finance_funds", [{ id: RESERVE, organization: ORG, name: "Reserve", kind: "reserve", status: "active" }]);
    db.seed("payment_requests", [
      { id: A, organization: ORG, member: MEMBER, title: "Late fee", amount: 60, amount_paid: 0, status: "overdue", due_date: "2026-10-01", request_type: "late_fee", date_created: "2026-10-01", fund: OPERATING },
      { id: B, organization: ORG, member: MEMBER, title: "Roof assessment", amount: 400, amount_paid: 100, status: "partially_paid", due_date: "2026-10-15", request_type: "special_assessment", date_created: "2026-09-01", fund: RESERVE },
      { id: C, organization: ORG, member: MEMBER, title: "December dues", amount: 250, amount_paid: 0, status: "active", due_date: "2026-12-01", request_type: "monthly_dues", date_created: "2026-11-01", fund: OPERATING },
    ]);
    // $40 of credit the member holds (a credit row from an earlier overpayment).
    db.seed("payment_allocations", [{ id: "held-1", organization: ORG, member: MEMBER, transaction: "tx-old", payment_request: null, fund: OPERATING, kind: "credit", amount: 40 }]);
  };

  const quoteFor = async (order: string, chargeIds: string[], amountCents: number | null) => {
    const { quote } = await import("#core/shared/billing/quote");
    const { asApplyOrder } = await import("#core/shared/funds/allocate");
    const { DEFAULT_FEE_SETTINGS } = await import("#core/shared/billing/fee-settings");
    const open = db.all("payment_requests").filter((r) => r.member === MEMBER && ["active", "overdue", "partially_paid"].includes(r.status));
    return quote({
      charges: open.map((c) => ({
        id: c.id,
        fundId: c.fund ?? null,
        remainingCents: Math.round((c.amount - c.amount_paid) * 100),
        dueDate: c.due_date,
        requestType: c.request_type,
        createdAt: c.date_created,
        title: c.title,
        source: null,
      })),
      chargeIds,
      amountCents,
      heldCreditCents: 4000,
      method: "us_bank_account",
      communityState: "OR",
      fee: DEFAULT_FEE_SETTINGS,
      order: asApplyOrder(order),
      operatingFundId: OPERATING,
    });
  };

  for (const order of ["due_date_then_type", "due_date_only", "fees_last"]) {
    for (const [label, ticked, amount] of [
      ["all three, in full", [A, B, C], null],
      ["two of three, partial", [B, C], 30000],
    ] as const) {
      it(`${order}: ${label}`, async () => {
        seedMember(order);
        let q;
        try {
          q = await quoteFor(order, [...ticked], amount);
        } catch (e: any) {
          // An order that pins fees refuses a payment without them; the sheet would too.
          expect(e.code).toBe("pinned_missing");
          return;
        }
        const { quoteMetadata } = await import("#core/server/utils/pay-quote");
        const { DEFAULT_FEE_SETTINGS } = await import("#core/shared/billing/fee-settings");
        const ev = JSON.parse(fixture("payment_intent.succeeded.json"));
        ev.account = "acct_1Qfixture";
        Object.assign(ev.data.object, {
          id: `pi_preview_${order}_${ticked.length}`,
          amount: q.totalCents,
          metadata: { organization_id: ORG, member_id: MEMBER, payment_request_id: "", ...quoteMetadata(q, DEFAULT_FEE_SETTINGS, [...ticked]) },
        });
        rawBody = JSON.stringify(ev);
        await handler({} as H3Event);
        await handler({} as H3Event);

        const txId = txns()[0]!.id;
        const booked = allocs()
          .filter((a) => a.transaction === txId && a.kind === "payment")
          .map((a) => [a.payment_request, a.fund, Math.round(a.amount * 100)]);
        expect(booked).toEqual(q.lines.map((l) => [l.chargeId, l.fundId, l.cents]));
        expect(allocs().filter((a) => a.transaction === txId && a.kind === "credit")).toEqual([]);
      });
    }
  }
});

// An unpaid attempt, and a late word about an old one, never move whoever is
// subscribing (docs/spec-saving-state.md §6).
describe("platform subscriptions — events that must not move anyone", () => {
  const ACCOUNT = "acc-1";
  const account = () => db.one("billing_accounts", ACCOUNT)!;
  const send = (type: string, object: Record<string, any>) => {
    rawBody = JSON.stringify({ id: "evt_platform", object: "event", type, livemode: false, data: { object } });
    return handler({} as H3Event);
  };
  const sub = (over: Record<string, any> = {}) => ({
    id: "sub_new",
    object: "subscription",
    customer: "cus_acc",
    status: "active",
    metadata: { app: "hoaconnect", billing_account_id: ACCOUNT },
    items: { data: [{ quantity: 3, price: { id: "p", recurring: { interval: "year" } } }] },
    ...over,
  });
  const invoice = (over: Record<string, any> = {}) => ({
    id: "in_new",
    object: "invoice",
    customer: "cus_acc",
    subscription: "sub_new",
    billing_reason: "subscription_create",
    subscription_details: { metadata: { app: "hoaconnect", billing_account_id: ACCOUNT } },
    ...over,
  });

  beforeEach(async () => {
    vi.stubGlobal("mapStripeStatus", (await import("#core/server/utils/billing-account")).mapStripeStatus);
    db.seed("billing_accounts", [{ id: ACCOUNT, name: "Acme", stripe_customer_id: "cus_acc", subscription_status: "trial", status: "active", billing_cycle: "monthly" }]);
  });

  it.each(["incomplete", "incomplete_expired"])("a card form that was opened (%s) leaves the account as it was", async (status) => {
    const before = { ...account() };
    await send("customer.subscription.updated", sub({ status }));
    expect(account()).toEqual(before);
  });

  it("a declined first card leaves the account as it was, not past due", async () => {
    const before = { ...account() };
    await send("invoice.payment_failed", invoice());
    expect(account()).toEqual(before);
  });

  it("a trial's $0 first invoice doesn't make it active", async () => {
    await send("invoice.paid", invoice({ amount_paid: 0 }));
    expect(account()).toMatchObject({ subscription_status: "trial" });
  });

  it("a trial counts once its card is in, not when the form opens or is left", async () => {
    Object.assign(account(), { subscription_status: "expired", status: "suspended" });
    const before = { ...account() };
    const trial = { status: "trialing", trial_end: 1800000000, pending_setup_intent: "seti_1" };
    await send("customer.subscription.created", sub(trial));
    await send("customer.subscription.deleted", sub({ ...trial, status: "canceled" }));
    expect(account()).toEqual(before);
    await send("customer.subscription.updated", sub({ ...trial, pending_setup_intent: null }));
    expect(account()).toMatchObject({ subscription_status: "trial", status: "active", stripe_subscription_id: "sub_new", trial_ends_at: new Date(1800000000000).toISOString() });
  });

  it("payment records the subscription, its seats and its interval", async () => {
    await send("customer.subscription.updated", sub());
    expect(account()).toMatchObject({ subscription_status: "active", stripe_subscription_id: "sub_new", seats_purchased: 3, billing_cycle: "yearly" });
  });

  it("a renewal that fails is still past due", async () => {
    await send("customer.subscription.updated", sub());
    await send("invoice.payment_failed", invoice({ billing_reason: "subscription_cycle" }));
    expect(account()).toMatchObject({ subscription_status: "past_due" });
  });

  it("the end of an old subscription, arriving late, doesn't cancel the new one", async () => {
    await send("customer.subscription.updated", sub());
    const after = { ...account() };
    await send("customer.subscription.deleted", sub({ id: "sub_old", status: "canceled" }));
    expect(account()).toEqual(after);
    await send("customer.subscription.deleted", sub({ status: "canceled" }));
    expect(account()).toMatchObject({ subscription_status: "canceled" });
  });

  it("nor for a community", async () => {
    const ours = { customer: "cus_Rorgfixture", metadata: { organization_id: ORG } };
    await send("customer.subscription.updated", sub(ours));
    await send("customer.subscription.deleted", sub({ ...ours, id: "sub_old", status: "canceled" }));
    expect(org()).toMatchObject({ subscription_status: "active", stripe_subscription_id: "sub_new" });
  });

  it("a community's payment doesn't subscribe a billing account on the same Stripe customer", async () => {
    Object.assign(account(), { stripe_customer_id: "cus_Rorgfixture" });
    const before = { ...account() };
    await send("customer.subscription.updated", sub({ customer: "cus_Rorgfixture", metadata: { organization_id: ORG } }));
    await send("invoice.paid", invoice({ customer: "cus_Rorgfixture", amount_paid: 100, subscription_details: { metadata: { organization_id: ORG } } }));
    expect(account()).toEqual(before);
    expect(org()).toMatchObject({ subscription_status: "active" });
  });

  it("an attempt the board replaced with another plan asks nobody for a hand", async () => {
    const left = { customer: "cus_Rorgfixture", status: "incomplete_expired" };
    await send("customer.subscription.updated", sub({ ...left, metadata: { organization_id: ORG, replaced: "true" } }));
    expect((globalThis as any).openAutoSupportRequest).not.toHaveBeenCalled();
    await send("customer.subscription.updated", sub({ ...left, metadata: { organization_id: ORG } }));
    expect((globalThis as any).openAutoSupportRequest).toHaveBeenCalledOnce();
  });
});
