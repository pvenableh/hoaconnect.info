/**
 * Webhook guards (docs/spec-pay-link.md §7, package 3.5): the event ledger
 * (a second delivery of an event id is a no-op; in-flight claims are 409;
 * stale and failed claims are taken over) and the account guard (a Connect
 * event that names a community must come from its account; a dues payment
 * never arrives on the platform account).
 *
 * Same harness as the replay suites: fixtures as raw bytes, `constructEvent`
 * mocked to parse them, a stateful in-memory Directus with the ledger's
 * unique key.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";
import { MemoryDirectus } from "./support/memory-directus";
import { LEDGER_UNIQUE, deliverChecked } from "./support/webhook-ids";
import { resetEventLedgerWarning, pruneEventLedger } from "#core/server/utils/stripe-event-ledger";

const { constructEvent, chargesRetrieve, paymentMethodsRetrieve, btList, extRetrieve } = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  chargesRetrieve: vi.fn(),
  paymentMethodsRetrieve: vi.fn(),
  btList: vi.fn(),
  extRetrieve: vi.fn(),
}));

vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any) {
    this.webhooks = { constructEvent };
    this.charges = { retrieve: chargesRetrieve };
    this.paymentMethods = { retrieve: paymentMethodsRetrieve };
    this.balanceTransactions = { list: btList };
    this.accounts = { retrieveExternalAccount: extRetrieve };
    this.transfers = { retrieve: vi.fn() };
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
const ACCT = "acct_1Qfixture";

const fixture = (name: string) => readFileSync(resolve(__dirname, "fixtures/stripe", name), "utf8");
/** A fixture as an event object, edited, with its id. */
const eventOf = (name: string, edit?: (ev: any) => void) => {
  const ev = JSON.parse(fixture(name));
  edit?.(ev);
  return ev;
};

let db: MemoryDirectus;
let rawBody: string;
let support: Map<string, any>;

const send = (ev: unknown) => {
  rawBody = JSON.stringify(ev);
  return deliverChecked(() => handler({} as H3Event), {
    ops: () => db.ops,
    stripeCalls: () => chargesRetrieve.mock.calls.length + paymentMethodsRetrieve.mock.calls.length + btList.mock.calls.length,
  });
};
const withId = (ev: any, id: string) => ({ ...ev, id });

const events = () => db.all("stripe_webhook_events");
const eventRow = (id: string) => db.all("stripe_webhook_events", { stripe_event_id: { _eq: id } })[0];
const txns = () => db.all("payment_transactions");
/** What the money looks like: compared before and after a redelivery. */
const money = () => ({
  txns: txns().map((t) => [t.status, t.amount, t.net_amount ?? null, t.disputed ?? null]),
  allocs: db.all("payment_allocations").map((a) => [a.kind, a.amount]),
  charges: db.all("payment_requests").map((c) => [c.title, c.amount_paid, c.status]),
  ledger: db.all("org_audit_log").map((e) => e.event_type),
  payouts: db.all("stripe_payouts").map((p) => [p.stripe_payout_id, p.status]),
  org: (({ connect_onboarding_status, connect_charges_enabled, connect_payouts_enabled }) => ({ connect_onboarding_status, connect_charges_enabled, connect_payouts_enabled }))(db.one("hoa_organizations", ORG)!),
});
/** Every collection but the ledger, as rows. */
const everything = () => Object.fromEntries([...db.rows.entries()].filter(([c]) => c !== "stripe_webhook_events").map(([c, r]) => [c, JSON.parse(JSON.stringify(r))]));

beforeEach(() => {
  vi.clearAllMocks();
  resetEventLedgerWarning();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("PAYMENT_FEE_FIELDS", "1");
  db = new MemoryDirectus({
    payment_transactions: ["stripe_payment_intent_id"],
    payment_allocations: ["dedupe_key"],
    payment_requests: ["dedupe_key"],
    stripe_payouts: ["stripe_payout_id"],
    ...LEDGER_UNIQUE,
  });
  db.seed("hoa_organizations", [
    { id: ORG, name: "Oak Court HOA", stripe_connect_account_id: ACCT, payments_test_mode: true, returned_payment_fee: 25, connect_onboarding_status: "pending" },
  ]);
  db.seed("hoa_members", [{ id: MEMBER, organization: ORG, first_name: "Dana", last_name: "Reyes", email: "dana@example.com", user: "user-dana" }]);
  db.seed("payment_requests", [
    { id: REQUEST, organization: ORG, member: MEMBER, title: "November dues", request_type: "monthly_dues", amount: 250, amount_paid: 0, amount_remaining: 250, status: "active", due_date: "2026-11-01", paid_at: null },
  ]);
  db.seed("finance_funds", [{ id: OPERATING, organization: ORG, name: "Operating", kind: "operating", status: "active" }]);
  db.seed("bank_accounts", [{ id: "bank-1", organization: ORG, mask: "6789", receives_payments: true }]);
  support = new Map();

  chargesRetrieve.mockImplementation(async (id: string) => ({ id, balance_transaction: { fee: 780, fee_details: [{ type: "stripe_fee", amount: 780 }] } }));
  paymentMethodsRetrieve.mockImplementation(async (id: string) => ({ id, type: "card", card: { brand: "visa", last4: "4242", funding: "credit" } }));
  btList.mockResolvedValue({ data: [], has_more: false });
  extRetrieve.mockResolvedValue({ id: "ba_1", last4: "6789" });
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
  // One entry per autoKey, as the real openAutoSupportRequest does.
  vi.stubGlobal("openAutoSupportRequest", vi.fn(async (input: any) => {
    if (support.has(input.autoKey)) return { id: support.get(input.autoKey).id, created: false };
    support.set(input.autoKey, { id: `sr-${support.size + 1}`, ...input });
    return { id: `sr-${support.size}`, created: true };
  }));
  vi.stubGlobal("closeWaiversOfPaidCharge", vi.fn(async () => 0));
  vi.stubGlobal("notifyPaymentReceived", vi.fn(async () => true));
  vi.stubGlobal("notifyPaymentReturned", vi.fn(async () => true));
  vi.stubGlobal("notifyPaymentDisputed", vi.fn(async () => true));
  vi.stubGlobal("notifyPaymentOnItsWay", vi.fn(async () => true));
  vi.stubGlobal("notifyVerifyBank", vi.fn(async () => true));
  vi.stubGlobal("notifyUsers", vi.fn(async () => ({ bell: 1, push: 0, email: 0 })));
  vi.stubGlobal("paymentStaffUserIds", vi.fn(async () => ["user-treasurer"]));
  vi.stubGlobal("writeAuditEntry", async (entry: any) => (await db.request({ op: "createItem", collection: "org_audit_log", data: entry })).id);
});
afterEach(() => vi.unstubAllEnvs());

// ── A second delivery is a no-op, per event type handled (§7.3) ────────────

const payout = (status: string) => ({
  id: "evt_payout_paid",
  object: "event",
  type: `payout.${status}`,
  livemode: false,
  account: ACCT,
  data: { object: { id: "po_1", object: "payout", amount: 25000, currency: "usd", status, arrival_date: 1765843200, automatic: true, destination: "ba_1", livemode: false } },
});

const CASES: Array<{ type: string; event: () => any; before?: string[] }> = [
  { type: "payment_intent.succeeded", event: () => eventOf("payment_intent.succeeded.json") },
  { type: "payment_intent.processing", event: () => eventOf("payment_intent.processing.bank.json") },
  { type: "payment_intent.payment_failed", event: () => eventOf("payment_intent.payment_failed.bank.json"), before: ["payment_intent.processing.bank.json"] },
  {
    type: "payment_intent.canceled",
    event: () => eventOf("payment_intent.payment_failed.bank.json", (ev) => ((ev.id = "evt_canceled"), (ev.type = "payment_intent.canceled"), (ev.data.object.status = "canceled"))),
    before: ["payment_intent.processing.bank.json"],
  },
  { type: "charge.succeeded", event: () => eventOf("charge.succeeded.json"), before: ["payment_intent.succeeded.json"] },
  { type: "charge.refunded", event: () => eventOf("charge.refunded.partial.json"), before: ["payment_intent.succeeded.json", "charge.succeeded.json"] },
  { type: "charge.failed", event: () => eventOf("charge.failed.bank.json"), before: ["payment_intent.processing.bank.json"] },
  {
    type: "charge.dispute.created",
    event: () => eventOf("charge.dispute.created.json"),
    before: ["payment_intent.processing.bank.json", "payment_intent.succeeded.bank.json", "charge.succeeded.bank.json"],
  },
  {
    type: "charge.dispute.closed",
    event: () => eventOf("charge.dispute.closed.lost.json"),
    before: ["payment_intent.processing.bank.json", "payment_intent.succeeded.bank.json", "charge.succeeded.bank.json", "charge.dispute.created.json"],
  },
  { type: "payout.paid", event: () => payout("paid") },
  { type: "account.updated", event: () => eventOf("account.updated.json") },
];

describe.each(CASES)("$type: a second delivery", ({ event, before }) => {
  beforeEach(async () => {
    for (const name of before ?? []) expect(await send(eventOf(name))).toEqual({ received: true });
  });

  it("with the same event id is a no-op: no handler runs, nothing is written but the ledger", async () => {
    const ev = event();
    expect(await send(ev)).toEqual({ received: true });
    expect(eventRow(ev.id)).toMatchObject({ status: "done", attempts: 1, account: ACCT, livemode: false });
    const after = everything();
    const calls = [chargesRetrieve.mock.calls.length, paymentMethodsRetrieve.mock.calls.length, btList.mock.calls.length];

    expect(await send(ev)).toEqual({ received: true, duplicate: true });
    expect(everything()).toEqual(after);
    expect([chargesRetrieve.mock.calls.length, paymentMethodsRetrieve.mock.calls.length, btList.mock.calls.length]).toEqual(calls);
    expect(events().filter((r) => r.stripe_event_id === ev.id)).toHaveLength(1);
  });

  it("with a new event id still books once (the handlers' own guards)", async () => {
    const ev = event();
    await send(ev);
    const once = money();
    expect(await send(withId(ev, `${ev.id}_resend`))).toEqual({ received: true });
    expect(money()).toEqual(once);
    expect(eventRow(`${ev.id}_resend`)).toMatchObject({ status: "done" });
  });
});

it("the ledger row names the community and the object", async () => {
  await send(eventOf("payment_intent.succeeded.json"));
  expect(eventRow("evt_3QfixturePI")).toMatchObject({
    type: "payment_intent.succeeded",
    object_id: "pi_3QfixtureDues",
    organization: ORG,
    status: "done",
    finished_at: expect.any(String),
    received_at: expect.any(String),
  });
});

// ── The account guard (§7.2) ───────────────────────────────────────────────

describe("the account guard", () => {
  it("a mismatched account is refused, logged and booked nowhere; two such events open one support request", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const evil = (id: string, name: string) => eventOf(name, (ev) => ((ev.id = id), (ev.account = "acct_Evil")));

    expect(await send(evil("evt_evil_1", "payment_intent.succeeded.json"))).toEqual({ received: true, refused: "account_mismatch" });
    expect(await send(evil("evt_evil_2", "payment_intent.processing.bank.json"))).toEqual({ received: true, refused: "account_mismatch" });

    expect(txns()).toEqual([]);
    expect(db.all("payment_allocations")).toEqual([]);
    expect(db.one("payment_requests", REQUEST)).toMatchObject({ amount_paid: 0, status: "active" });
    expect(eventRow("evt_evil_1")).toMatchObject({
      status: "refused",
      reason: "account_mismatch",
      organization: ORG,
      details: { eventAccount: "acct_Evil", orgId: ORG, orgAccount: ACCT },
    });
    expect(warn.mock.calls.some((c) => String(c[0]).includes("evt_evil_1") && String(c[0]).includes("acct_Evil") && String(c[0]).includes(ACCT))).toBe(true);
    expect([...support.keys()]).toEqual([`webhook_account:acct_Evil:${ORG}`]);
    expect(support.get(`webhook_account:acct_Evil:${ORG}`)).toMatchObject({
      category: "bug",
      body: expect.stringContaining(`A Stripe event from account acct_Evil named Oak Court HOA, whose account is ${ACCT}. It was not booked.`),
    });
    // A redelivery of the refused event is a duplicate.
    expect(await send(evil("evt_evil_1", "payment_intent.succeeded.json"))).toEqual({ received: true, duplicate: true });
  });

  it("a dispute is checked through its transaction's community", async () => {
    for (const name of ["payment_intent.processing.bank.json", "payment_intent.succeeded.bank.json", "charge.succeeded.bank.json"]) await send(eventOf(name));
    const before = money();
    expect(await send(eventOf("charge.dispute.created.json", (ev) => (ev.account = "acct_Evil")))).toEqual({ received: true, refused: "account_mismatch" });
    expect(money()).toEqual(before);
  });

  it("an organization_id with no org row is refused unknown_org", async () => {
    const ev = eventOf("payment_intent.succeeded.json", (e) => (e.data.object.metadata.organization_id = "99999999-9999-4999-8999-999999999999"));
    expect(await send(ev)).toEqual({ received: true, refused: "unknown_org" });
    expect(txns()).toEqual([]);
    expect(eventRow(ev.id)).toMatchObject({ status: "refused", reason: "unknown_org" });
    expect(support.size).toBe(0);
  });

  it("a dues payment on the platform account (no `account`) is refused platform_dues", async () => {
    const ev = eventOf("payment_intent.succeeded.json", (e) => delete e.account);
    expect(await send(ev)).toEqual({ received: true, refused: "platform_dues" });
    const charge = eventOf("charge.refunded.partial.json", (e) => {
      delete e.account;
      e.data.object.metadata = { organization_id: ORG };
    });
    expect(await send(charge)).toEqual({ received: true, refused: "platform_dues" });
    expect(txns()).toEqual([]);
    expect(eventRow(ev.id)).toMatchObject({ status: "refused", reason: "platform_dues" });
  });

  it("the platform's own events (AI credits) are not dues and pass", async () => {
    const ev = { id: "evt_ai", type: "payment_intent.succeeded", livemode: false, data: { object: { id: "pi_ai", metadata: { kind: "ai_credits", org_id: ORG, credits: "100" } } } };
    expect(await send(ev)).toEqual({ received: true });
    expect(eventRow("evt_ai")).toMatchObject({ status: "done", account: null });
  });

  it("a payout with `account` and no metadata is allowed", async () => {
    expect(await send(payout("paid"))).toEqual({ received: true });
    expect(db.all("stripe_payouts")).toEqual([expect.objectContaining({ stripe_payout_id: "po_1", organization: ORG, status: "paid" })]);
    expect(eventRow("evt_payout_paid")).toMatchObject({ status: "done", organization: ORG });
  });

  it("another product's intent is ignored, and the ledger says so", async () => {
    const ev = { id: "evt_other", type: "payment_intent.succeeded", livemode: false, data: { object: { id: "pi_other", metadata: { app: "hue-studio" } } } };
    expect(await send(ev)).toEqual({ received: true, ignored: "not_hoaconnect" });
    expect(eventRow("evt_other")).toMatchObject({ status: "ignored", reason: "not_hoaconnect" });
  });

  it("a mode mismatch is refused and the ledger says so", async () => {
    const ev = eventOf("payment_intent.succeeded.json", (e) => (e.livemode = true));
    vi.stubGlobal("getStripeWebhookSecrets", () => [{ secret: "whsec_live", mode: "live" }]);
    vi.stubGlobal("useRuntimeConfig", () => ({ stripeSecretKeyTest: "sk_test_x", stripeSecretKeyLive: "sk_live_x", public: {} }));
    expect(await send(ev)).toEqual({ received: true, refused: "mode_mismatch" });
    expect(eventRow(ev.id)).toMatchObject({ status: "refused", reason: "mode_mismatch" });
  });
});

// ── Claims (§7.1 step 3) ───────────────────────────────────────────────────

describe("claims", () => {
  const seedClaim = (status: string, ageMs: number, attempts = 1) =>
    db.seed("stripe_webhook_events", [
      { stripe_event_id: "evt_3QfixturePI", type: "payment_intent.succeeded", status, attempts, received_at: new Date(Date.now() - ageMs).toISOString() },
    ]);

  it("a processing claim under 5 minutes old answers 409 and books nothing", async () => {
    seedClaim("processing", 60_000);
    await expect(send(eventOf("payment_intent.succeeded.json"))).rejects.toMatchObject({ statusCode: 409 });
    expect(txns()).toEqual([]);
    expect(support.size).toBe(0);
    expect(eventRow("evt_3QfixturePI")).toMatchObject({ status: "processing", attempts: 1 });
  });

  it("a processing claim over 5 minutes old (a crashed run) is taken over", async () => {
    seedClaim("processing", 6 * 60_000);
    expect(await send(eventOf("payment_intent.succeeded.json"))).toEqual({ received: true });
    expect(txns()).toHaveLength(1);
    expect(eventRow("evt_3QfixturePI")).toMatchObject({ status: "done", attempts: 2 });
  });

  it("a failed claim is taken over", async () => {
    seedClaim("failed", 1000, 2);
    expect(await send(eventOf("payment_intent.succeeded.json"))).toEqual({ received: true });
    expect(txns()).toHaveLength(1);
    expect(eventRow("evt_3QfixturePI")).toMatchObject({ status: "done", attempts: 3, reason: null });
  });

  it("two retries of a failed claim at the same moment: one takes it over, the other is in flight", async () => {
    seedClaim("failed", 1000, 2);
    const results = await Promise.allSettled([send(eventOf("payment_intent.succeeded.json")), send(eventOf("payment_intent.succeeded.json"))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { statusCode: 409 } });
    expect(txns()).toHaveLength(1);
    expect(db.all("stripe_webhook_events")).toEqual([expect.objectContaining({ stripe_event_id: "evt_3QfixturePI", status: "done", attempts: 3 })]);
  });

  it("a row that can't be deleted is taken over in place", async () => {
    seedClaim("failed", 1000, 2);
    const real = db.request.bind(db);
    db.request = async (op: any) => {
      if (op.op === "deleteItem" && op.collection === "stripe_webhook_events") throw Object.assign(new Error("forbidden"), { response: { status: 403 } });
      return real(op);
    };
    expect(await send(eventOf("payment_intent.succeeded.json"))).toEqual({ received: true });
    expect(txns()).toHaveLength(1);
    expect(eventRow("evt_3QfixturePI")).toMatchObject({ status: "done", attempts: 3 });
  });

  it("a handler that throws leaves the row failed; Stripe's retry books once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const real = db.request.bind(db);
    let fail = true;
    db.request = async (op: any) => {
      // The allocation write fails after the transaction row is written (review finding 8).
      if (fail && op.op === "createItems" && op.collection === "payment_allocations") {
        fail = false;
        throw new Error("Directus down");
      }
      return real(op);
    };
    await expect(send(eventOf("payment_intent.succeeded.json"))).rejects.toThrow("Directus down");
    expect(eventRow("evt_3QfixturePI")).toMatchObject({ status: "failed", reason: "Directus down", attempts: 1 });
    expect(support.has("webhook_error:evt_3QfixturePI")).toBe(true);

    expect(await send(eventOf("payment_intent.succeeded.json"))).toEqual({ received: true });
    expect(await send(eventOf("payment_intent.succeeded.json"))).toEqual({ received: true, duplicate: true });
    expect(txns()).toHaveLength(1);
    expect(db.all("payment_allocations")).toEqual([expect.objectContaining({ kind: "payment", amount: 250 })]);
    expect(eventRow("evt_3QfixturePI")).toMatchObject({ status: "done", attempts: 2 });
  });

  it("bad signatures write nothing", async () => {
    constructEvent.mockImplementation(() => {
      throw new Error("No signatures found matching the expected signature");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(send(eventOf("payment_intent.succeeded.json"))).rejects.toMatchObject({ statusCode: 400 });
    expect(db.ops).toEqual([]);
  });
});

// ── Before the apply (§7.1 notes) ──────────────────────────────────────────

describe("with the collection missing", () => {
  it("the webhook runs as before the ledger, with one warning per process", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = db.request.bind(db);
    db.request = async (op: any) => {
      if (op.collection === "stripe_webhook_events") {
        throw Object.assign(new Error("forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });
      }
      return real(op);
    };
    expect(await send(eventOf("payment_intent.succeeded.json"))).toEqual({ received: true });
    expect(await send(eventOf("payment_intent.succeeded.json"))).toEqual({ received: true });
    expect(txns()).toHaveLength(1);
    expect(db.all("payment_allocations")).toHaveLength(1);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("[stripe-ledger]"))).toHaveLength(1);
  });
});

// ── Retention (D-119) ──────────────────────────────────────────────────────

describe("pruneEventLedger", () => {
  it("deletes rows received over 180 days ago, in one batched delete", async () => {
    const now = new Date("2026-12-13T00:00:00.000Z");
    db.seed("stripe_webhook_events", [
      { stripe_event_id: "evt_old", received_at: "2026-06-01T00:00:00.000Z" },
      { stripe_event_id: "evt_new", received_at: "2026-12-01T00:00:00.000Z" },
    ]);
    expect(await pruneEventLedger(db, now)).toEqual({ ran: true, before: "2026-06-16T00:00:00.000Z" });
    expect(events().map((r) => r.stripe_event_id)).toEqual(["evt_new"]);
    expect(db.ops.filter((o) => o.op === "deleteItems")).toHaveLength(1);
  });

  it("before the apply, does nothing", async () => {
    const forbidden = { request: async () => Promise.reject(Object.assign(new Error("forbidden"), { response: { status: 403 } })) };
    expect(await pruneEventLedger(forbidden)).toMatchObject({ ran: false });
  });
});
