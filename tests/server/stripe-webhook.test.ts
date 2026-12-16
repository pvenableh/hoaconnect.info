// Money-path tests for POST /api/stripe/webhook — the only writer of the
// financial ledger. Covers the three flows Connect activation depends on:
//   • payment_intent.succeeded → an idempotent payment_transactions row
//     (Stripe retries the same event; a duplicate would double-count the
//     linked payment request's amount_paid)
//   • account.updated → syncs the org's Connect onboarding/charges/payouts flags
//   • ai_credits top-ups → still short-circuit to the wallet, untouched by the above
//
// Same harness as connect-endpoints.test.ts: Nitro auto-imports stubbed as
// globals, Stripe mocked. @directus/sdk commands are mocked into tagged objects
// so the stubbed request() can both dispatch and be asserted on.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";

const { constructEvent, stripeKeys } = vi.hoisted(() => ({ constructEvent: vi.fn(), stripeKeys: [] as string[] }));

vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any, key: string) {
    stripeKeys.push(key);
    this.webhooks = { constructEvent };
    // The subscription as Stripe has it now: the event's own.
    this.subscriptions = { retrieve: async () => constructEvent.mock.results.at(-1)!.value.data.object };
  }
  (MockStripe as any).errors = { StripeError };
  (MockStripe as any).webhooks = { constructEvent };
  return { default: MockStripe };
});

vi.mock("@directus/sdk", () => ({
  createItem: (collection: string, data: unknown) => ({ cmd: "createItem", collection, data }),
  createItems: (collection: string, data: unknown) => ({ cmd: "createItems", collection, data }),
  updateItem: (collection: string, id: string, data: unknown) => ({
    cmd: "updateItem",
    collection,
    id,
    data,
  }),
  readItems: (collection: string, query: unknown) => ({ cmd: "readItems", collection, query }),
  readItem: (collection: string, id: string, query?: unknown) => ({
    cmd: "readItem",
    collection,
    id,
    query,
  }),
}));

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const handler = (await import("#core/server/api/stripe/webhook.post")).default as (
  event: H3Event
) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const REQUEST = "33333333-3333-4333-8333-333333333333";
const OPERATING = "fund-operating";
const RESERVE = "fund-reserve";
const event = {} as H3Event;

type Cmd = { cmd: string; collection: string; id?: string; data?: any; query?: any };

/** Rows the stubbed Directus returns per collection for readItems/readItem. */
let reads: Record<string, any[]>;
let directusRequest: ReturnType<typeof vi.fn>;
let creditWallet: ReturnType<typeof vi.fn>;
let notifyPaymentReceived: ReturnType<typeof vi.fn>;
let notifySubscriptionActivated: ReturnType<typeof vi.fn>;
let openAutoSupportRequest: ReturnType<typeof vi.fn>;
let closeWaiversOfPaidCharge: ReturnType<typeof vi.fn>;

/** Every command the handler sent to Directus, in order. */
const commands = () => directusRequest.mock.calls.map((c) => c[0] as Cmd);
const writes = (cmd: "createItem" | "createItems" | "updateItem", collection: string) =>
  commands().filter((c) => c.cmd === cmd && c.collection === collection);

const paymentIntent = (over: Record<string, any> = {}) => ({
  id: "pi_1",
  amount: 25000,
  currency: "usd",
  description: "January dues",
  customer: "cus_1",
  receipt_email: "resident@example.com",
  metadata: {
    organization_id: ORG,
    member_id: MEMBER,
    payment_request_id: REQUEST,
  },
  ...over,
});

/** The community's connected account: a dues event comes from it (direct charges, spec-pay-link §7.2). */
const ACCT = "acct_hoa";
const isDuesType = (type: string) => /^(payment_intent|charge)\./.test(type);
/** The event ledger's own commands (spec-pay-link §7.1), left out where a test counts the handler's. */
const notLedger = (c: Cmd) => c.collection !== "stripe_webhook_events";

/** `account`: left out, a dues event comes from ACCT; null, the platform's own account. */
const fire = async (type: string, object: unknown, account?: string | null) => {
  constructEvent.mockReturnValue({ id: "evt_1", type, data: { object }, account: account === undefined ? (isDuesType(type) ? ACCT : undefined) : (account ?? undefined) });
  return handler(event);
};

beforeEach(() => {
  vi.clearAllMocks();
  reads = {
    payment_transactions: [],
    hoa_organizations: [{ id: ORG, name: "Oak Court", stripe_connect_account_id: ACCT }],
    billing_accounts: [],
    finance_funds: [{ id: OPERATING, kind: "operating", status: "active" }],
    payment_allocations: [],
  };
  creditWallet = vi.fn(async () => ({ credited: true, balanceCredits: 1000 }));
  notifyPaymentReceived = vi.fn(async () => true);
  notifySubscriptionActivated = vi.fn(async () => true);
  openAutoSupportRequest = vi.fn(async () => ({ id: "sr-1", created: true }));
  closeWaiversOfPaidCharge = vi.fn(async () => 0);

  directusRequest = vi.fn(async (cmd: Cmd) => {
    if (cmd.cmd === "readItems") return reads[cmd.collection] ?? [];
    if (cmd.cmd === "readItem") return (reads[cmd.collection] ?? [])[0] ?? null;
    return { id: "new-row" };
  });

  vi.stubGlobal("useRuntimeConfig", () => ({
    stripeSecretKeyTest: "sk_test_x",
    stripeSecretKeyLive: "",
    public: {},
  }));
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("STRIPE_API_VERSION", "2024-11-20.acacia");
  vi.stubGlobal("getHeader", () => "t=1,v1=sig");
  vi.stubGlobal("readRawBody", async () => "{}");
  vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets("whsec_x"));
  stubStripeModeGlobals();
  vi.stubGlobal("getTypedDirectus", () => ({ request: directusRequest }));
  vi.stubGlobal("creditWallet", creditWallet);
  vi.stubGlobal("notifyPaymentReceived", notifyPaymentReceived);
  vi.stubGlobal("notifySubscriptionActivated", notifySubscriptionActivated);
  vi.stubGlobal("openAutoSupportRequest", openAutoSupportRequest);
  vi.stubGlobal("closeWaiversOfPaidCharge", closeWaiversOfPaidCharge);
  vi.stubGlobal("mapStripeStatus", () => ({ subscription_status: "active", status: "active" }));
});

describe("signature verification", () => {
  it("rejects a body whose signature does not verify — before any write", async () => {
    constructEvent.mockImplementation(() => {
      throw new Error("No signatures found matching the expected signature");
    });
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(directusRequest).not.toHaveBeenCalled();
  });

  it("rejects a request with no stripe-signature header", async () => {
    vi.stubGlobal("getHeader", () => undefined);
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(constructEvent).not.toHaveBeenCalled();
  });

  it("accepts an event signed by the Connect endpoint's secret", async () => {
    vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets("whsec_account", "whsec_connect"));
    constructEvent.mockImplementation((_body: string, _sig: string, secret: string) => {
      if (secret !== "whsec_connect") throw new Error("No signatures found matching the expected signature");
      return { id: "evt_c", type: "payout.paid", data: { object: { id: "po_1", amount: 100 } }, account: "acct_hoa" };
    });
    await expect(handler(event)).resolves.toMatchObject({ received: true });
    expect(constructEvent.mock.calls.map((c) => c[2])).toEqual(["whsec_account", "whsec_connect"]);
  });

  it("stops at the first secret that verifies", async () => {
    vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets("whsec_account", "whsec_connect"));
    constructEvent.mockReturnValue({ id: "evt_a", type: "payout.paid", data: { object: { id: "po_1", amount: 100 } } });
    await handler(event);
    expect(constructEvent).toHaveBeenCalledTimes(1);
  });

  it("rejects an event that neither secret verifies, before any write", async () => {
    vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets("whsec_account", "whsec_connect"));
    constructEvent.mockImplementation(() => {
      throw new Error("No signatures found matching the expected signature");
    });
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(constructEvent).toHaveBeenCalledTimes(2);
    expect(directusRequest).not.toHaveBeenCalled();
  });

  it("answers 500 when no secret is configured", async () => {
    vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets());
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 500 });
    expect(constructEvent).not.toHaveBeenCalled();
  });
});

describe("payment_intent.succeeded", () => {
  it("writes one payment_transactions row in dollars, org/member/request-scoped", async () => {
    const res = await fire("payment_intent.succeeded", paymentIntent());

    expect(res).toEqual({ received: true });
    const [row] = writes("createItem", "payment_transactions");
    expect(row!.data).toMatchObject({
      status: "succeeded",
      organization: ORG,
      member: MEMBER,
      payment_request: REQUEST,
      amount: 250, // cents → dollars
      currency: "usd",
      stripe_payment_intent_id: "pi_1",
      stripe_customer_id: "cus_1",
      receipt_email: "resident@example.com",
    });
  });

  it("credits the linked payment request and marks it paid when fully covered", async () => {
    reads.payment_requests = [{ id: REQUEST, organization: ORG, amount: 250, amount_paid: 0 }];

    await fire("payment_intent.succeeded", paymentIntent());

    const [update] = writes("updateItem", "payment_requests");
    expect(update!.id).toBe(REQUEST);
    expect(update!.data).toMatchObject({
      amount_paid: 250,
      amount_remaining: 0,
      status: "paid",
    });
    expect(update!.data.paid_at).toEqual(expect.any(String));
    // Paid in full: a waiver of it still open closes (docs/spec-money-approvals.md).
    expect(closeWaiversOfPaidCharge).toHaveBeenCalledWith(ORG, REQUEST);
  });

  it("leaves a partially covered request partially_paid", async () => {
    reads.payment_requests = [{ id: REQUEST, amount: 400, amount_paid: 50 }];

    await fire("payment_intent.succeeded", paymentIntent());

    const [update] = writes("updateItem", "payment_requests");
    expect(update!.data).toMatchObject({
      amount_paid: 300,
      amount_remaining: 100,
      status: "partially_paid",
    });
    // Still owed: a waiver of the rest stays open.
    expect(closeWaiversOfPaidCharge).not.toHaveBeenCalled();
  });

  it("is idempotent: a redelivered event writes nothing", async () => {
    reads.payment_transactions = [{ id: "existing" }];
    reads.payment_requests = [{ id: REQUEST, amount: 250, amount_paid: 250 }];

    await fire("payment_intent.succeeded", paymentIntent());

    expect(writes("createItem", "payment_transactions")).toHaveLength(0);
    // The real damage a duplicate would do: double-crediting the request.
    expect(writes("updateItem", "payment_requests")).toHaveLength(0);
  });

  it("tells the member who paid — once: a redelivered event sends no second receipt", async () => {
    reads.payment_requests = [{ id: REQUEST, amount: 250, amount_paid: 0 }];
    await fire("payment_intent.succeeded", paymentIntent());
    expect(notifyPaymentReceived).toHaveBeenCalledTimes(1);
    expect(notifyPaymentReceived.mock.calls[0]![1]).toEqual({
      organizationId: ORG,
      memberId: MEMBER,
      amount: 250,
      currency: "usd",
      label: "January dues",
      transactionId: "new-row",
      lines: [expect.objectContaining({ chargeId: REQUEST, amountCents: 25000 })],
    });

    notifyPaymentReceived.mockClear();
    reads.payment_transactions = [{ id: "existing" }];
    await fire("payment_intent.succeeded", paymentIntent());
    expect(notifyPaymentReceived).not.toHaveBeenCalled();
  });

  it("a representative's payment books to the owner and is told with who paid", async () => {
    await fire("payment_intent.succeeded", paymentIntent({ metadata: { ...paymentIntent().metadata, paid_by_member_id: "m-rep" } }));
    expect(writes("createItem", "payment_transactions")[0]!.data).toMatchObject({ member: MEMBER });
    expect(notifyPaymentReceived.mock.calls[0]![1]).toMatchObject({ memberId: MEMBER, paidByMemberId: "m-rep" });
  });

  it("an AI credit top-up is not a resident's payment: no receipt", async () => {
    await fire("payment_intent.succeeded", { ...paymentIntent(), metadata: { kind: "ai_credits", org_id: ORG, credits: "100" } });
    expect(notifyPaymentReceived).not.toHaveBeenCalled();
  });

  it("dedupes on the PaymentIntent id against a succeeded row, or the pending row a bank payment left", async () => {
    await fire("payment_intent.succeeded", paymentIntent());

    const lookup = commands().find(
      (c) => c.cmd === "readItems" && c.collection === "payment_transactions"
    );
    expect(lookup!.query.filter).toEqual({
      stripe_payment_intent_id: { _eq: "pi_1" },
      status: { _in: ["succeeded", "pending", "failed"] },
    });
  });

  it("records an HOA Connect intent (tagged) even when it carries no org", async () => {
    await fire("payment_intent.succeeded", paymentIntent({ metadata: { app: "hoaconnect" } }));

    const [row] = writes("createItem", "payment_transactions");
    expect(row!.data).toMatchObject({ organization: null, member: null, payment_request: null });
    expect(writes("updateItem", "payment_requests")).toHaveLength(0);
  });

  it("ignores an intent that isn't HOA Connect's — the Stripe account is Hue's, shared", async () => {
    // Hue's other products charge on the platform's own account (no `account`).
    for (const metadata of [{}, { app: "hue-studio" }, { organization_id: "" }]) {
      const res = await fire("payment_intent.succeeded", paymentIntent({ metadata }), null);
      expect(res).toEqual({ received: true, ignored: "not_hoaconnect" });
    }
    await fire("payment_intent.payment_failed", paymentIntent({ metadata: {} }), null);
    expect(commands().filter(notLedger)).toEqual([]);
    expect(notifyPaymentReceived).not.toHaveBeenCalled();
  });

  it("records a failed intent as a failed transaction (no request credit)", async () => {
    await fire("payment_intent.payment_failed", paymentIntent());

    const [row] = writes("createItem", "payment_transactions");
    expect(row!.data).toMatchObject({ status: "failed", amount: 250 });
    expect(writes("updateItem", "payment_requests")).toHaveLength(0);
  });
});

describe("payment_intent.succeeded with metadata.charge_ids (one payment, several charges)", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"; // due Jan
  const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"; // due Feb
  const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"; // due Mar

  const multi = (ids: string[], amountCents: number) =>
    paymentIntent({
      amount: amountCents,
      metadata: { organization_id: ORG, member_id: MEMBER, charge_ids: ids.join(",") },
    });

  beforeEach(() => {
    reads.payment_requests = [
      { id: B, amount: 200, amount_paid: 0, due_date: "2026-02-01" },
      { id: A, amount: 100, amount_paid: 0, due_date: "2026-01-01" },
      { id: C, amount: 300, amount_paid: 50, due_date: "2026-03-01" },
    ];
    // The split reads each charge back by id; the default stub returns row 0
    // for every readItem, which would credit the wrong charge.
    directusRequest.mockImplementation(async (cmd: Cmd) => {
      if (cmd.cmd === "readItems") return reads[cmd.collection] ?? [];
      if (cmd.cmd === "readItem") return (reads[cmd.collection] ?? []).find((r) => r.id === cmd.id) ?? null;
      return { id: "new-row" };
    });
  });

  const updates = () => Object.fromEntries(writes("updateItem", "payment_requests").map((u) => [u.id, u.data]));
  const allocations = () => writes("createItems", "payment_allocations").flatMap((c) => c.data as any[]);

  it("settles the oldest due charge first, then the next, regardless of the ids' order", async () => {
    await fire("payment_intent.succeeded", multi([C, B, A], 25000)); // $250 toward $100 + $200 + $250

    const u = updates();
    expect(Object.keys(u)).toEqual([A, B]); // C untouched
    expect(u[A]).toMatchObject({ amount_paid: 100, amount_remaining: 0, status: "paid" });
    expect(u[B]).toMatchObject({ amount_paid: 150, amount_remaining: 50, status: "partially_paid" });
  });

  it("pays every charge in full when the payment covers them all", async () => {
    await fire("payment_intent.succeeded", multi([A, B, C], 55000)); // $100 + $200 + $250 remaining

    const u = updates();
    expect(u[A]).toMatchObject({ amount_paid: 100, status: "paid" });
    expect(u[B]).toMatchObject({ amount_paid: 200, status: "paid" });
    expect(u[C]).toMatchObject({ amount_paid: 300, amount_remaining: 0, status: "paid" });
  });

  it("books an overpayment as the member's credit in Operating, never above a charge's amount", async () => {
    await fire("payment_intent.succeeded", multi([A, B], 35000)); // $50 more than A + B

    const u = updates();
    expect(u[A]).toMatchObject({ amount_paid: 100, status: "paid" });
    expect(u[B]).toMatchObject({ amount_paid: 200, amount_remaining: 0, status: "paid" });
    const rows = allocations();
    expect(rows.map((r) => [r.kind, r.payment_request, r.amount])).toEqual([
      ["payment", A, 100],
      ["payment", B, 200],
      ["credit", null, 50],
    ]);
    expect(rows.find((r) => r.kind === "credit")).toMatchObject({ fund: OPERATING, member: MEMBER });
  });

  it("writes one allocation row per charge paid, in one request, with the charge's fund (none: Operating)", async () => {
    reads.payment_requests = reads.payment_requests!.map((c) => (c.id === B ? { ...c, fund: RESERVE } : c));
    await fire("payment_intent.succeeded", multi([A, B, C], 55000));

    expect(writes("createItems", "payment_allocations")).toHaveLength(1);
    expect(allocations()).toEqual([
      expect.objectContaining({ organization: ORG, transaction: "new-row", member: MEMBER, kind: "payment", payment_request: A, fund: OPERATING, amount: 100 }),
      expect.objectContaining({ kind: "payment", payment_request: B, fund: RESERVE, amount: 200 }),
      expect.objectContaining({ kind: "payment", payment_request: C, fund: OPERATING, amount: 250 }),
    ]);
    expect(allocations().every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date))).toBe(true);
  });

  it("reads the charges through the payment's organization", async () => {
    await fire("payment_intent.succeeded", multi([A, B], 30000));
    const read = commands().find((c) => c.cmd === "readItems" && c.collection === "payment_requests");
    // One read (D-60): the member's open charges and the named ones, always inside this organization.
    expect(read!.query.filter).toEqual({
      _and: [
        { organization: { _eq: ORG } },
        {
          _or: [
            { _and: [{ member: { _eq: MEMBER } }, { status: { _in: ["active", "overdue", "partially_paid"] } }] },
            { id: { _in: [A, B] } },
          ],
        },
      ],
    });
  });

  it("puts the split on the ledger entry: per fund, and the credit", async () => {
    const ledger: any[] = [];
    vi.stubGlobal("writeAuditEntry", async (e: any) => ledger.push(e));
    reads.hoa_organizations = [{ id: ORG, name: "Oak Court", stripe_connect_account_id: ACCT }];
    await fire("payment_intent.succeeded", multi([A, B], 35000));
    expect(ledger[0].payload).toMatchObject({ allocations: [{ fund: OPERATING, amount: 300 }], credit: 50 });
  });

  it("links the transaction to the first charge and records the whole amount once", async () => {
    await fire("payment_intent.succeeded", multi([A, B], 30000));

    const rows = writes("createItem", "payment_transactions");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data).toMatchObject({ amount: 300, payment_request: A });
  });

  it("ignores ids that are not this org's charges instead of throwing", async () => {
    const ghost = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    await fire("payment_intent.succeeded", multi([ghost, A], 10000));

    const u = updates();
    expect(Object.keys(u)).toEqual([A]);
    expect(u[A]).toMatchObject({ amount_paid: 100, status: "paid" });
  });

  it("is still idempotent: a redelivered split event credits nothing twice", async () => {
    reads.payment_transactions = [{ id: "tx_1" }];
    await fire("payment_intent.succeeded", multi([A, B], 30000));
    expect(writes("updateItem", "payment_requests")).toHaveLength(0);
    expect(writes("createItem", "payment_transactions")).toHaveLength(0);
    expect(writes("createItems", "payment_allocations")).toHaveLength(0);
  });
});

describe("ai_credits top-ups", () => {
  const topUp = () =>
    paymentIntent({
      id: "pi_credits",
      metadata: { kind: "ai_credits", org_id: ORG, credits: "1000" },
    });

  it("credits the org wallet, idempotent on the PaymentIntent id", async () => {
    await fire("payment_intent.succeeded", topUp());

    expect(creditWallet).toHaveBeenCalledWith({
      orgId: ORG,
      kind: "purchase",
      credits: 1000,
      stripeId: "pi_credits",
    });
  });

  it("is platform revenue — never a payment_transactions row", async () => {
    await fire("payment_intent.succeeded", topUp());

    expect(writes("createItem", "payment_transactions")).toHaveLength(0);
    expect(commands().filter(notLedger)).toEqual([]);
  });

  it("a dues payment does not touch the AI wallet", async () => {
    await fire("payment_intent.succeeded", paymentIntent());
    expect(creditWallet).not.toHaveBeenCalled();
  });
});

describe("account.updated (Connect onboarding sync)", () => {
  const account = (over: Record<string, any> = {}) => ({
    id: "acct_org",
    charges_enabled: true,
    payouts_enabled: true,
    details_submitted: true,
    ...over,
  });

  beforeEach(() => {
    reads.hoa_organizations = [{ id: ORG }];
  });

  it("marks the org active once charges AND payouts are enabled", async () => {
    await fire("account.updated", account());

    const [update] = writes("updateItem", "hoa_organizations");
    expect(update!.id).toBe(ORG);
    expect(update!.data).toEqual({
      connect_onboarding_status: "active",
      connect_charges_enabled: true,
      connect_payouts_enabled: true,
    });
  });

  it("stays pending while onboarding is incomplete", async () => {
    await fire("account.updated", account({ charges_enabled: false, payouts_enabled: false }));

    expect(writes("updateItem", "hoa_organizations")[0]!.data).toEqual({
      connect_onboarding_status: "pending",
      connect_charges_enabled: false,
      connect_payouts_enabled: false,
    });
  });

  it("charges without payouts is still pending — not active", async () => {
    await fire("account.updated", account({ payouts_enabled: false }));

    expect(writes("updateItem", "hoa_organizations")[0]!.data).toMatchObject({
      connect_onboarding_status: "pending",
      connect_charges_enabled: true,
      connect_payouts_enabled: false,
    });
  });

  it("a disabled_reason marks the account restricted", async () => {
    await fire(
      "account.updated",
      account({
        charges_enabled: false,
        payouts_enabled: false,
        requirements: { disabled_reason: "requirements.past_due" },
      })
    );

    expect(writes("updateItem", "hoa_organizations")[0]!.data).toMatchObject({
      connect_onboarding_status: "restricted",
    });
  });

  it("matches the org by connect account id", async () => {
    await fire("account.updated", account());

    const lookup = commands().find(
      (c) => c.cmd === "readItems" && c.collection === "hoa_organizations"
    );
    expect(lookup!.query.filter).toEqual({ stripe_connect_account_id: { _eq: "acct_org" } });
  });

  it("no-ops (and does not throw) for an account no org claims", async () => {
    reads.hoa_organizations = [];
    const res = await fire("account.updated", account());

    expect(res).toEqual({ received: true });
    expect(writes("updateItem", "hoa_organizations")).toHaveLength(0);
  });
});

describe("payout events", () => {
  it("are acknowledged without a ledger write (funds land in the org's own bank)", async () => {
    reads.hoa_organizations = [];
    const res = await fire(
      "payout.paid",
      { id: "po_1", amount: 25000, currency: "usd", status: "paid", arrival_date: 1 },
      "acct_org"
    );

    expect(res).toEqual({ received: true });
    // Only the community's mode is read (spec §7); nothing is written.
    expect(commands().filter(notLedger).every((op) => op.cmd === "readItems" && op.collection === "hoa_organizations")).toBe(true);
  });
});

// launch-followups Session 2: one email to HOA Connect when a community starts paying.
describe("telling HOA Connect when a community subscribes", () => {
  const meta = { app: "hoaconnect", organization_id: ORG, band_slug: "boutique", units: "28" };
  const sub = (status = "active") => ({
    id: "sub_1",
    object: "subscription",
    status,
    customer: "cus_org",
    metadata: meta,
    items: { data: [{ price: { id: "price_x", recurring: { interval: "month" } } }] },
  });
  const paidInvoice = () => ({
    id: "in_1",
    object: "invoice",
    customer: "cus_org",
    subscription: "sub_1",
    subscription_details: { metadata: meta },
    lines: { data: [{ price: { recurring: { interval: "year" } } }] },
  });
  const org = (subscription_status: string | null) => ({
    id: ORG,
    name: "Harbor Court",
    slug: "harbor",
    subscription_status,
    stripe_customer_id: "cus_org",
  });

  it("sends once when a community's subscription first becomes active, after the write", async () => {
    reads.hoa_organizations = [org("trial")];
    await fire("customer.subscription.updated", sub());
    expect(notifySubscriptionActivated).toHaveBeenCalledTimes(1);
    expect(notifySubscriptionActivated).toHaveBeenCalledWith({
      orgId: ORG,
      orgName: "Harbor Court",
      previousStatus: "trial",
      band: "boutique",
      units: "28",
      interval: "month",
    });
    const write = directusRequest.mock.calls.findIndex((c) => c[0].cmd === "updateItem" && c[0].collection === "hoa_organizations");
    expect(write).toBeGreaterThanOrEqual(0);
    expect(directusRequest.mock.invocationCallOrder[write]).toBeLessThan(notifySubscriptionActivated.mock.invocationCallOrder[0]!);
  });

  it("sends nothing on a replay or a renewal", async () => {
    reads.hoa_organizations = [org("active")];
    await fire("customer.subscription.updated", sub());
    await fire("invoice.paid", paidInvoice());
    expect(notifySubscriptionActivated).not.toHaveBeenCalled();
  });

  it("sends when the first payment arrives before the subscription update", async () => {
    reads.hoa_organizations = [org("trial")];
    await fire("invoice.paid", paidInvoice());
    expect(notifySubscriptionActivated).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: ORG, previousStatus: "trial", band: "boutique", units: "28", interval: "year" })
    );
  });

  it("says when a lapsed community pays again", async () => {
    reads.hoa_organizations = [org("past_due")];
    await fire("customer.subscription.updated", sub());
    expect(notifySubscriptionActivated).toHaveBeenCalledWith(expect.objectContaining({ previousStatus: "past_due" }));
  });

  it("sends nothing for an unpaid checkout", async () => {
    reads.hoa_organizations = [org("trial")];
    await fire("customer.subscription.created", sub("incomplete"));
    expect(notifySubscriptionActivated).not.toHaveBeenCalled();
  });

  it("still answers 200 when the email can't be sent", async () => {
    reads.hoa_organizations = [org("trial")];
    notifySubscriptionActivated.mockRejectedValueOnce(new Error("SendGrid down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(fire("customer.subscription.updated", sub())).resolves.toEqual({ received: true });
    expect(writes("updateItem", "hoa_organizations")).toHaveLength(1);
  });
});

// Operator console Phase 3: entries HOA Connect raises in its own support inbox.
describe("paid add-ons on a subscription event", () => {
  const sub = (items: Array<[string, string]>) => ({
    id: "sub_1",
    object: "subscription",
    status: "active",
    customer: "cus_org",
    metadata: { app: "hoaconnect", organization_id: ORG },
    items: { data: items.map(([id, interval]) => ({ price: { id, recurring: { interval } } })) },
  });
  const written = () =>
    directusRequest.mock.calls.map(([c]: [any]) => c).find((c: any) => c.cmd === "updateItem" && c.collection === "hoa_organizations")?.data;

  beforeEach(() => {
    vi.stubGlobal("useRuntimeConfig", () => ({
      stripeSecretKeyTest: "sk_test_x",
      stripeSecretKeyLive: "",
      stripeAddonStoragePriceTest: "price_storage_month",
      stripeAddonStoragePriceYearlyTest: "price_storage_year",
      public: {},
    }));
    reads.hoa_organizations = [{ id: ORG, name: "Harbor Court", subscription_status: "active", stripe_customer_id: "cus_org" }];
  });

  it("counts the yearly Extra Storage price on a yearly band as the add-on, billed yearly", async () => {
    await fire("customer.subscription.updated", sub([["band_year", "year"], ["price_storage_year", "year"]]));
    expect(written()).toMatchObject({ billing_cycle: "yearly", active_addons: { extra_storage_100: true } });
  });

  it("counts the monthly price as before, and no add-on price as none", async () => {
    await fire("customer.subscription.updated", sub([["band_month", "month"], ["price_storage_month", "month"]]));
    expect(written()).toMatchObject({ billing_cycle: "monthly", active_addons: { extra_storage_100: true } });
    directusRequest.mockClear();
    await fire("customer.subscription.updated", sub([["band_month", "month"]]));
    expect(written()).toMatchObject({ active_addons: {} });
  });
});

describe("automatic support entries", () => {
  const org = { id: ORG, name: "Harbor Court", slug: "harbor", subscription_status: "active", stripe_customer_id: "cus_org" };

  it("one per failed invoice, with the community", async () => {
    reads.hoa_organizations = [org];
    await fire("invoice.payment_failed", {
      id: "in_9",
      object: "invoice",
      customer: "cus_org",
      amount_due: 24900,
      currency: "usd",
      attempt_count: 2,
      subscription_details: { metadata: { app: "hoaconnect" } },
    });
    expect(openAutoSupportRequest).toHaveBeenCalledWith(
      expect.objectContaining({ autoKey: "payment_failed:in_9", category: "billing", subject: "Payment failed: Harbor Court", organizationId: ORG })
    );
  });

  it("one per agency invoice that fails, with the billing account", async () => {
    reads.billing_accounts = [{ id: "acc-1", name: "Acme Management", stripe_customer_id: "cus_acc" }];
    await fire("invoice.payment_failed", { id: "in_8", object: "invoice", customer: "cus_acc", subscription_details: { metadata: { app: "hoaconnect" } } });
    expect(openAutoSupportRequest).toHaveBeenCalledWith(expect.objectContaining({ autoKey: "payment_failed:in_8", billingAccountId: "acc-1" }));
  });

  it("one per signup whose first payment never completed", async () => {
    reads.hoa_organizations = [{ ...org, subscription_status: "trial" }];
    await fire("customer.subscription.updated", {
      id: "sub_x",
      object: "subscription",
      status: "incomplete_expired",
      customer: "cus_org",
      metadata: { app: "hoaconnect" },
      items: { data: [] },
    });
    expect(openAutoSupportRequest).toHaveBeenCalledWith(expect.objectContaining({ autoKey: "signup_incomplete:sub_x", organizationId: ORG }));
  });

  it("one per verified event the handler failed on, and none for a bad signature", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("getTypedDirectus", () => {
      throw new Error("Directus down");
    });
    await expect(fire("payment_intent.succeeded", paymentIntent())).rejects.toThrow("Directus down");
    expect(openAutoSupportRequest).toHaveBeenCalledWith(expect.objectContaining({ autoKey: "webhook_error:evt_1", subject: "Stripe webhook failed: payment_intent.succeeded" }));
    openAutoSupportRequest.mockClear();
    constructEvent.mockImplementation(() => {
      throw new Error("No signatures found");
    });
    await expect(handler(event)).rejects.toBeTruthy();
    expect(openAutoSupportRequest).not.toHaveBeenCalled();
  });
});

// Test mode per community (docs/spec-payments-exact.md §7, package 1.10): the
// key follows event.livemode, and an event whose mode disagrees with its
// community's is refused, never booked.
describe("test mode per community", () => {
  const saved = { mode: process.env.STRIPE_MODE, fields: process.env.PAYMENT_FEE_FIELDS };
  beforeEach(() => {
    stripeKeys.length = 0;
    process.env.STRIPE_MODE = "live";
    process.env.PAYMENT_FEE_FIELDS = "1";
    vi.stubGlobal("isStripeLiveMode", () => true);
    vi.stubGlobal("useRuntimeConfig", () => ({ stripeSecretKeyTest: "sk_test_x", stripeSecretKeyLive: "sk_live_x", public: {} }));
    vi.stubGlobal("getStripeWebhookSecrets", () => [
      { secret: "whsec_live", mode: "live" },
      { secret: "whsec_test", mode: "test" },
    ]);
  });
  afterEach(() => {
    for (const [k, v] of [["STRIPE_MODE", saved.mode], ["PAYMENT_FEE_FIELDS", saved.fields]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  /** Deliver an event signed by the endpoint of `signedBy` mode. */
  const deliver = (type: string, object: unknown, livemode: boolean, signedBy: "live" | "test" = livemode ? "live" : "test") => {
    constructEvent.mockImplementation((_b: string, _s: string, secret: string) => {
      if (secret !== `whsec_${signedBy}`) throw new Error("No signatures found matching the expected signature");
      return { id: "evt_m", type, livemode, data: { object }, ...(isDuesType(type) ? { account: ACCT } : {}) };
    });
    return handler(event);
  };
  const orgIn = (testMode: boolean) => {
    reads.hoa_organizations = [{ id: ORG, payments_test_mode: testMode, stripe_connect_account_id: ACCT }];
  };

  it("a test community's test payment books, with the test key and livemode false", async () => {
    orgIn(true);
    await expect(deliver("payment_intent.succeeded", { ...paymentIntent(), livemode: false }, false)).resolves.toEqual({ received: true });
    expect(stripeKeys).not.toContain("sk_live_x");
    expect(stripeKeys).toContain("sk_test_x");
    const [row] = writes("createItem", "payment_transactions");
    expect(row!.data).toMatchObject({ organization: ORG, livemode: false });
    expect(notifyPaymentReceived.mock.calls[0]![1]).toMatchObject({ testMode: true });
  });

  it("a live event for a test community is refused, never booked", async () => {
    orgIn(true);
    await expect(deliver("payment_intent.succeeded", { ...paymentIntent(), livemode: true }, true)).resolves.toEqual({
      received: true,
      refused: "mode_mismatch",
    });
    expect(writes("createItem", "payment_transactions")).toHaveLength(0);
  });

  it("a test event for a live community is refused, never booked", async () => {
    orgIn(false);
    await expect(deliver("payment_intent.succeeded", { ...paymentIntent(), livemode: false }, false)).resolves.toEqual({
      received: true,
      refused: "mode_mismatch",
    });
    expect(writes("createItem", "payment_transactions")).toHaveLength(0);
  });

  it("a live community's live payment books with the live key and livemode true", async () => {
    orgIn(false);
    await deliver("payment_intent.succeeded", { ...paymentIntent(), livemode: true }, true);
    expect(stripeKeys.at(-1)).toBe("sk_live_x");
    expect(writes("createItem", "payment_transactions")[0]!.data).toMatchObject({ livemode: true });
  });

  it("a live event signed by a test endpoint is refused before any read or write", async () => {
    orgIn(false);
    await expect(deliver("payment_intent.succeeded", { ...paymentIntent(), livemode: true }, true, "test")).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(directusRequest).not.toHaveBeenCalled();
  });

  it("a Connect account event follows the community found by its account", async () => {
    reads.hoa_organizations = [{ id: ORG, payments_test_mode: true }];
    const res = await deliver("account.updated", { id: "acct_org", charges_enabled: true, payouts_enabled: true }, true);
    expect(res).toEqual({ received: true, refused: "mode_mismatch" });
    expect(writes("updateItem", "hoa_organizations")).toHaveLength(0);
  });
});
