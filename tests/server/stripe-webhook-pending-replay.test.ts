/**
 * Stripe webhook REPLAY fixtures for bank payments that clear, fail or come
 * back, and for disputes (spec-payments-exact §3, package 1.4; decision D-D:
 * at `processing` the transaction is recorded and the charges read "On its
 * way"; allocations wait for `succeeded`).
 *
 * As in stripe-webhook-replay.test.ts: each fixture is a Stripe event as
 * delivered, the handler writes to a STATEFUL in-memory Directus, and every
 * event is delivered at least twice. Assertions are about the rows and the
 * money after the replays.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";
import { MemoryDirectus } from "./support/memory-directus";
import { ID_MODES, LEDGER_UNIQUE, deliverChecked, stampEventId, type IdMode } from "./support/webhook-ids";
import { chargesOnTheirWay } from "#core/shared/billing/pending-payments";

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
const OPERATING = "fund-operating";
const PI = "pi_3QfixtureBank";

const fixture = (name: string) => readFileSync(resolve(__dirname, "fixtures/stripe", name), "utf8");

let db: MemoryDirectus;
let receipts: any[];
let returned: any[];
let disputes: any[];
let onItsWay: any[];
let verify: any[];
let rawBody: string;
/** How each delivery's event id is made (spec-pay-link §7.3); "new event id" unless a block says otherwise. */
let idMode: IdMode;

const deliver = async (name: string) => {
  rawBody = fixture(name);
  return deliverChecked(() => handler({} as H3Event), { ops: () => db.ops });
};
/** Deliver every name, each twice in a row: Stripe's at-least-once. */
const deliverTwice = async (...names: string[]) => {
  for (const n of names) {
    expect(await deliver(n)).toEqual({ received: true });
    expect(await deliver(n)).toEqual(idMode === "same event id" ? { received: true, duplicate: true } : { received: true });
  }
};
/** Each replayed block runs with the same event id and with a new one. */
const eachIdMode = (title: string, body: () => void) =>
  describe.each(ID_MODES)(`${title} (%s)`, (mode) => {
    beforeEach(() => {
      idMode = mode;
    });
    body();
  });

const txns = () => db.all("payment_transactions");
const tx = () => txns()[0]!;
const allocs = () => db.all("payment_allocations");
const allocSum = () => allocs().reduce((s, r) => s + Math.round(r.amount * 100), 0);
const request = () => db.one("payment_requests", REQUEST)!;
const feeCharges = () => db.all("payment_requests").filter((r) => r.title === "Returned payment fee");
const ledger = (type: string) => db.all("org_audit_log", { event_type: { _eq: type } });
const onTheirWay = () => chargesOnTheirWay(txns());

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  // The fee, pending_since, disputed, livemode and returned_payment_fee fields are applied.
  vi.stubEnv("PAYMENT_FEE_FIELDS", "1");
  db = new MemoryDirectus({
    payment_transactions: ["stripe_payment_intent_id"],
    payment_allocations: ["dedupe_key"],
    payment_requests: ["dedupe_key"],
    ...LEDGER_UNIQUE,
  });
  idMode = "new event id";
  db.seed("hoa_organizations", [
    { id: ORG, name: "Oak Court", stripe_connect_account_id: "acct_1Qfixture", payments_test_mode: true, returned_payment_fee: 25 },
  ]);
  db.seed("hoa_members", [
    { id: MEMBER, organization: ORG, first_name: "Dana", last_name: "Reyes", email: "dana@example.com", user: "user-dana" },
  ]);
  db.seed("payment_requests", [
    { id: REQUEST, organization: ORG, member: MEMBER, title: "November dues", request_type: "monthly_dues", amount: 250, amount_paid: 0, amount_remaining: 250, status: "active", due_date: "2026-11-01", paid_at: null },
  ]);
  db.seed("finance_funds", [{ id: OPERATING, organization: ORG, name: "Operating", kind: "operating", status: "active" }]);
  receipts = [];
  returned = [];
  disputes = [];
  onItsWay = [];
  verify = [];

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
  vi.stubGlobal("openAutoSupportRequest", vi.fn(async () => null));
  vi.stubGlobal("closeWaiversOfPaidCharge", vi.fn(async () => 0));
  vi.stubGlobal("notifyPaymentReceived", async (_d: unknown, r: any) => (receipts.push(r), true));
  vi.stubGlobal("notifyPaymentReturned", async (_d: unknown, r: any) => (returned.push(r), true));
  vi.stubGlobal("notifyPaymentDisputed", async (_d: unknown, r: any) => (disputes.push(r), true));
  vi.stubGlobal("notifyPaymentOnItsWay", async (_d: unknown, r: any) => (onItsWay.push(r), true));
  vi.stubGlobal("notifyVerifyBank", async (_d: unknown, r: any) => (verify.push(r), true));
  vi.stubGlobal("writeAuditEntry", async (entry: any) => (await db.request({ op: "createItem", collection: "org_audit_log", data: entry })).id);
});
afterEach(() => vi.unstubAllEnvs());

eachIdMode("owner notices (spec-payments-owner §6)", () => {
  it("on its way: told once per event, however often it is delivered", async () => {
    await deliverTwice("payment_intent.processing.bank.json");
    expect(onItsWay).toEqual([expect.objectContaining({ organizationId: ORG, memberId: MEMBER, amount: 253, testMode: true })]);
  });

  it("failed: told once, with the charges it named so what is owed can be said", async () => {
    await deliverTwice("payment_intent.processing.bank.json");
    await deliverTwice("payment_intent.payment_failed.bank.json");
    expect(returned).toHaveLength(1);
    expect(returned[0]).toMatchObject({ organizationId: ORG, memberId: MEMBER, chargeIds: [REQUEST] });
  });

  it("a bank to verify: the owner is sent the hosted page", async () => {
    rawBody = JSON.stringify({
      id: "evt_verify",
      account: "acct_1Qfixture",
      type: "payment_intent.requires_action",
      livemode: false,
      data: { object: { id: PI, livemode: false, metadata: { app: "hoaconnect", organization_id: ORG, member_id: MEMBER }, next_action: { type: "verify_with_microdeposits", verify_with_microdeposits: { hosted_verification_url: "https://payments.stripe.com/verify/x" } } } },
    });
    expect(await handler({} as H3Event)).toEqual({ received: true });
    expect(verify).toEqual([expect.objectContaining({ organizationId: ORG, memberId: MEMBER, url: "https://payments.stripe.com/verify/x" })]);
  });
});

eachIdMode("payment_intent.processing — replayed", () => {
  it("records one pending transaction, books nothing, and the charge reads On its way", async () => {
    await deliverTwice("payment_intent.processing.bank.json");

    expect(txns()).toHaveLength(1);
    expect(tx()).toMatchObject({
      status: "pending",
      amount: 253,
      convenience_fee: 3,
      organization: ORG,
      member: MEMBER,
      payment_request: REQUEST,
      stripe_payment_intent_id: PI,
      livemode: false,
      // The type is kept while it clears, so the pack says "online bank" (4.6).
      stripe_payment_method: "us_bank_account",
    });
    expect(typeof tx().pending_since).toBe("string");
    // D-D: nothing allocated, the charge untouched, no ledger row, no receipt.
    expect(allocs()).toEqual([]);
    expect(request()).toMatchObject({ amount_paid: 0, amount_remaining: 250, status: "active" });
    expect(ledger("payment_recorded")).toEqual([]);
    expect(receipts).toEqual([]);
    expect([...onTheirWay()]).toEqual([REQUEST]);
  });

  it("two deliveries at the same instant: the unique intent id keeps one row", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    rawBody = fixture("payment_intent.processing.bank.json");
    const both = await Promise.allSettled([handler({} as H3Event), handler({} as H3Event)]);
    if (idMode === "same event id") {
      // The ledger: the second finds the first's claim in flight (409), and Stripe retries it.
      expect(both.map((r) => (r.status === "fulfilled" ? r.value : (r.reason as any).statusCode))).toEqual([{ received: true }, 409]);
    } else {
      expect(both.map((r) => (r.status === "fulfilled" ? r.value : r.reason))).toEqual([{ received: true }, { received: true }]);
    }
    expect(txns()).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe("payment_intent.succeeded after processing — racing, with FUNDS_DEDUPE_KEYS=0", () => {
  // The flip is an update, which both deliveries pass: the allocation rows are
  // the guard, keyed whatever the flag says (review 1.9).
  it("two deliveries at the same instant book the payment once", async () => {
    vi.stubEnv("FUNDS_DEDUPE_KEYS", "0");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await deliver("payment_intent.processing.bank.json");
    rawBody = fixture("payment_intent.succeeded.bank.json");
    await Promise.all([handler({} as H3Event), handler({} as H3Event)]);
    expect(txns()).toHaveLength(1);
    expect(allocSum()).toBe(25000);
    expect(allocs().filter((r) => r.kind === "credit")).toEqual([]);
    expect(request()).toMatchObject({ amount_paid: 250, status: "paid" });
  });

  it("a delivery that reads the charge already settled finds the rows and books nothing", async () => {
    vi.stubEnv("FUNDS_DEDUPE_KEYS", "0");
    await deliver("payment_intent.processing.bank.json");
    await deliver("payment_intent.succeeded.bank.json");
    // A second delivery that read the row while it was still pending.
    tx().status = "pending";
    await deliver("payment_intent.succeeded.bank.json");
    expect(allocSum()).toBe(25000);
    expect(allocs().filter((r) => r.kind === "credit")).toEqual([]);
  });
});

describe("a new attempt on an intent that failed (review 1.9)", () => {
  it("a declined attempt, then a success on the same intent: the failed row is booked", async () => {
    // A decline at the sheet writes a failed row with nothing booked.
    const declined = JSON.parse(fixture("payment_intent.payment_failed.bank.json"));
    declined.data.object.latest_charge = "ch_declined";
    rawBody = JSON.stringify(declined);
    await handler({} as H3Event);
    expect(tx()).toMatchObject({ status: "failed" });

    await deliverTwice("payment_intent.processing.bank.json");
    expect(txns()).toHaveLength(1);
    expect(tx()).toMatchObject({ status: "pending", stripe_charge_id: "ch_3QfixtureBank" });

    await deliverTwice("payment_intent.succeeded.bank.json");
    expect(txns()).toHaveLength(1);
    expect(tx()).toMatchObject({ status: "succeeded" });
    expect(allocSum()).toBe(25000);
    expect(request()).toMatchObject({ amount_paid: 250, status: "paid" });
    expect(receipts).toHaveLength(1);
  });

  it("an old success redelivered after the bank returned the payment books nothing", async () => {
    await deliver("payment_intent.processing.bank.json");
    await deliver("payment_intent.succeeded.bank.json");
    await deliver("charge.failed.bank.json");
    expect(tx()).toMatchObject({ status: "failed" });
    const before = allocSum();
    await deliver("payment_intent.succeeded.bank.json");
    await deliver("payment_intent.processing.bank.json");
    expect(tx()).toMatchObject({ status: "failed" });
    expect(allocSum()).toBe(before);
  });
});

eachIdMode("payment_intent.succeeded after processing — replayed", () => {
  it("flips the same row, books it once (fee apart), writes one ledger row and one receipt", async () => {
    await deliver("payment_intent.processing.bank.json");
    const { id, pending_since } = tx();
    await deliverTwice("payment_intent.succeeded.bank.json", "charge.succeeded.bank.json");
    await deliver("payment_intent.processing.bank.json"); // a late redelivery of processing

    expect(txns()).toHaveLength(1);
    expect(tx()).toMatchObject({ id, pending_since, status: "succeeded", amount: 253, convenience_fee: 3, livemode: false, stripe_charge_id: "ch_3QfixtureBank", last4: "6789" });
    expect(allocs()).toEqual([expect.objectContaining({ transaction: id, payment_request: REQUEST, fund: OPERATING, kind: "payment", amount: 250 })]);
    expect(request()).toMatchObject({ amount_paid: 250, amount_remaining: 0, status: "paid" });
    expect(ledger("payment_recorded")).toHaveLength(1);
    expect(receipts).toHaveLength(1);
    expect(onTheirWay().size).toBe(0);
  });

  it("succeeded before processing (out of order): one succeeded row; the late processing changes nothing", async () => {
    await deliverTwice("payment_intent.succeeded.bank.json", "payment_intent.processing.bank.json");
    expect(txns()).toHaveLength(1);
    expect(tx()).toMatchObject({ status: "succeeded" });
    expect(allocSum()).toBe(25000);
    expect(onTheirWay().size).toBe(0);
  });
});

eachIdMode("payment_intent.payment_failed after processing — replayed", () => {
  beforeEach(() => deliver("payment_intent.processing.bank.json"));

  it("marks the row failed, books nothing, posts one returned-payment fee, tells the owner and treasurer once", async () => {
    await deliverTwice("payment_intent.payment_failed.bank.json");

    expect(txns()).toHaveLength(1);
    expect(tx()).toMatchObject({ status: "failed", livemode: false });
    expect(allocs()).toEqual([]);
    expect(request()).toMatchObject({ amount_paid: 0, amount_remaining: 250, status: "active" });
    expect(feeCharges()).toEqual([
      expect.objectContaining({ organization: ORG, member: MEMBER, request_type: "other", amount: 25, amount_remaining: 25, status: "active", fund: OPERATING, source_id: tx().id }),
    ]);
    expect(returned).toEqual([expect.objectContaining({ organizationId: ORG, memberId: MEMBER, amount: 253, afterSuccess: false, feeAmount: 25, testMode: true })]);
    expect(ledger("payment_refunded")).toEqual([]);
    expect(onTheirWay().size).toBe(0);
  });

  it("with no returned_payment_fee set, no fee charge is posted", async () => {
    db.rows.set("hoa_organizations", [{ ...db.one("hoa_organizations", ORG)!, returned_payment_fee: null }]);
    await deliverTwice("payment_intent.payment_failed.bank.json");
    expect(feeCharges()).toEqual([]);
    expect(returned).toEqual([expect.objectContaining({ feeAmount: 0 })]);
  });
});

eachIdMode("charge.failed after processing — replayed", () => {
  it("is the same failure as payment_failed; both arriving still fail it once", async () => {
    await deliver("payment_intent.processing.bank.json");
    await deliverTwice("charge.failed.bank.json", "payment_intent.payment_failed.bank.json");

    expect(tx()).toMatchObject({ status: "failed", stripe_charge_id: "ch_3QfixtureBank" });
    expect(allocs()).toEqual([]);
    expect(feeCharges()).toHaveLength(1);
    expect(returned).toHaveLength(1);
  });

  it("with no transaction (no processing seen) it writes nothing; payment_failed records the failure", async () => {
    await deliverTwice("charge.failed.bank.json");
    expect(txns()).toEqual([]);
    await deliverTwice("payment_intent.payment_failed.bank.json");
    expect(txns()).toEqual([expect.objectContaining({ status: "failed" })]);
    // A failure the app never saw clearing is not a returned payment: no fee, nobody told.
    expect(feeCharges()).toEqual([]);
    expect(returned).toEqual([]);
  });
});

eachIdMode("an ACH return after success (charge.failed on a booked payment) — replayed", () => {
  beforeEach(async () => {
    await deliver("payment_intent.processing.bank.json");
    await deliver("payment_intent.succeeded.bank.json");
    await deliver("charge.succeeded.bank.json");
  });

  it("reverses the booking once, reopens the charge, posts one fee, one ledger entry, one notice", async () => {
    await deliverTwice("charge.failed.bank.json");
    await deliver("payment_intent.succeeded.bank.json"); // a late redelivery of the success

    expect(tx()).toMatchObject({ status: "failed", net_amount: 0 });
    expect(allocs().filter((r) => r.kind === "refund")).toEqual([
      expect.objectContaining({ payment_request: REQUEST, fund: OPERATING, amount: -250, refund_ref: `fail:${PI}` }),
    ]);
    expect(allocSum()).toBe(0);
    // Due Nov 1 and now unpaid: overdue again.
    expect(request()).toMatchObject({ amount_paid: 0, amount_remaining: 250, status: "overdue", paid_at: null });
    expect(feeCharges()).toHaveLength(1);
    const back = ledger("payment_refunded");
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ payload: expect.objectContaining({ amount: 253, fully_refunded: true, reference: PI }) });
    expect(returned).toEqual([expect.objectContaining({ afterSuccess: true, amount: 253, feeAmount: 25 })]);
  });

  it("two deliveries at the same instant (FUNDS_DEDUPE_KEYS=1): one set of refund rows, one fee charge", async () => {
    vi.stubEnv("FUNDS_DEDUPE_KEYS", "1");
    vi.spyOn(console, "error").mockImplementation(() => {});
    rawBody = fixture("charge.failed.bank.json");
    // Same event id: the second is refused 409 while the first holds the claim.
    await Promise.allSettled([handler({} as H3Event), handler({} as H3Event)]);
    await deliver("charge.failed.bank.json");

    expect(allocs().filter((r) => r.kind === "refund").map((r) => r.amount)).toEqual([-250]);
    expect(request()).toMatchObject({ amount_paid: 0, amount_remaining: 250 });
    expect(feeCharges()).toHaveLength(1);
    expect(tx()).toMatchObject({ status: "failed" });
  });
});

eachIdMode("charge.dispute.* — replayed", () => {
  beforeEach(async () => {
    await deliver("payment_intent.processing.bank.json");
    await deliver("payment_intent.succeeded.bank.json");
    await deliver("charge.succeeded.bank.json");
  });
  const books = () => ({ allocs: allocs().map((r) => ({ ...r })), request: { ...request() }, net: tx().net_amount, status: tx().status });

  it("created: disputed = open, the board told once, the books untouched", async () => {
    const before = books();
    await deliverTwice("charge.dispute.created.json");

    expect(tx()).toMatchObject({ disputed: "open" });
    expect(books()).toEqual(before);
    expect(ledger("payment_refunded")).toEqual([]);
    expect(disputes).toEqual([expect.objectContaining({ organizationId: ORG, memberId: MEMBER, amount: 253, stage: "open", testMode: true })]);
  });

  it("closed won: disputed = won, told once, the books untouched", async () => {
    const before = books();
    await deliverTwice("charge.dispute.created.json", "charge.dispute.closed.won.json");

    expect(tx()).toMatchObject({ disputed: "won" });
    expect(books()).toEqual(before);
    expect(disputes.map((d) => d.stage)).toEqual(["open", "won"]);
  });

  it("closed lost: reversed like a refund once, the charge reopened, one ledger entry, told once", async () => {
    await deliverTwice("charge.dispute.created.json", "charge.dispute.closed.lost.json");

    expect(tx()).toMatchObject({ disputed: "lost", status: "refunded", net_amount: 0 });
    expect(allocs().filter((r) => r.kind === "refund")).toEqual([
      expect.objectContaining({ payment_request: REQUEST, amount: -250, refund_ref: "dispute:dp_1QfixtureBank" }),
    ]);
    expect(allocSum()).toBe(0);
    expect(request()).toMatchObject({ amount_paid: 0, amount_remaining: 250, status: "overdue" });
    const back = ledger("payment_refunded");
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ payload: expect.objectContaining({ amount: 253, fully_refunded: true }) });
    expect(disputes.map((d) => d.stage)).toEqual(["open", "lost"]);
    // A dispute is not a returned payment: no fee.
    expect(feeCharges()).toEqual([]);
  });

  // Stripe sends an ACH return after success as a dispute with a bank-failure
  // reason (docs.stripe.com/payments/ach-direct-debit, Transaction failures).
  it("an ACH return (dispute, insufficient_funds): booked as a returned payment once, fee posted, not an open dispute", async () => {
    await deliverTwice("charge.dispute.created.ach-return.json", "charge.dispute.closed.ach-return.json");

    expect(tx()).toMatchObject({ status: "failed", net_amount: 0, disputed: "lost" });
    expect(allocs().filter((r) => r.kind === "refund")).toEqual([
      expect.objectContaining({ payment_request: REQUEST, amount: -250, refund_ref: `fail:${PI}` }),
    ]);
    expect(allocSum()).toBe(0);
    expect(request()).toMatchObject({ amount_paid: 0, amount_remaining: 250 });
    expect(feeCharges()).toHaveLength(1);
    expect(returned).toEqual([expect.objectContaining({ afterSuccess: true, feeAmount: 25 })]);
    expect(disputes).toEqual([]);
    expect(ledger("payment_refunded")).toHaveLength(1);
  });

  it("a card dispute with reason insufficient_funds stays a dispute", async () => {
    tx().stripe_payment_method = "card";
    const raw = JSON.parse(fixture("charge.dispute.created.ach-return.json"));
    delete raw.data.object.payment_method_details;
    rawBody = JSON.stringify(raw);
    await handler({} as H3Event);
    expect(tx()).toMatchObject({ disputed: "open", status: "succeeded" });
    expect(returned).toEqual([]);
  });

  it("a dispute on a payment the app never booked is acknowledged and changes nothing", async () => {
    db.rows.set("payment_transactions", []);
    await deliverTwice("charge.dispute.created.json");
    expect(disputes).toEqual([]);
  });
});
