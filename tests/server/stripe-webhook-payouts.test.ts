/**
 * `payout.*` on the Connect endpoint (docs/spec-payments-desk.md §7.2, package
 * 4.5a): each event upserts one `stripe_payouts` row by `stripe_payout_id`, a
 * replay writes nothing, an older event never steps the status back; on
 * `paid` an automatic payout is itemised once (direct `ch_` and legacy `py_`
 * chains named by their PaymentIntent and given `payout`; the rest in
 * `items`); a manual payout is not itemised; a failed one tells the treasurer
 * once. Stripe is stubbed; Directus is the stateful in-memory double.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";
import { MemoryDirectus } from "./support/memory-directus";
import { LEDGER_UNIQUE } from "./support/webhook-ids";
import { checkBooks } from "#core/shared/money/books-check";

const { constructEvent, btList, chargesRetrieve, transfersRetrieve, extRetrieve } = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  btList: vi.fn(),
  chargesRetrieve: vi.fn(),
  transfersRetrieve: vi.fn(),
  extRetrieve: vi.fn(),
}));

vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any) {
    this.webhooks = { constructEvent };
    this.balanceTransactions = { list: btList };
    this.charges = { retrieve: chargesRetrieve };
    this.transfers = { retrieve: transfersRetrieve };
    this.accounts = { retrieveExternalAccount: extRetrieve };
    this.paymentMethods = { retrieve: vi.fn() };
  }
  (MockStripe as any).errors = { StripeError };
  (MockStripe as any).webhooks = { constructEvent };
  return { default: MockStripe };
});
vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const handler = (await import("#core/server/api/stripe/webhook.post")).default as (e: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const ACCT = "acct_1Qpayouts";
const BANK = "bank-chase";
let db: MemoryDirectus;
let rawBody: string;
const notifyUsers = vi.fn(async () => ({ bell: 1, push: 0, email: 0 }));

const payout = (over: Record<string, unknown> = {}) => ({
  id: "po_1",
  object: "payout",
  amount: 54351,
  currency: "usd",
  status: "pending",
  arrival_date: 1765843200,
  automatic: true,
  livemode: false,
  destination: "ba_1",
  failure_message: null,
  ...over,
});
let seq = 0;
const deliver = async (type: string, obj: Record<string, unknown>, account: string | null = ACCT) => {
  rawBody = JSON.stringify({ id: `evt_${++seq}`, type, livemode: false, account, data: { object: obj } });
  return handler({} as H3Event);
};
const rows = () => db.all("stripe_payouts");
const txns = () => db.all("payment_transactions");

// A direct card charge, a direct bank debit (py_ with its intent), a legacy
// destination payment (py_ → tr_ → platform ch_ → pi), a charge not booked
// here, a refund, and the payout's own line. Σ net = 543.51.
const LISTING = [
  { id: "txn_c", type: "charge", amount: 25775, fee: 805, net: 24970, source: { id: "ch_1", payment_intent: "pi_card" } },
  { id: "txn_a", type: "payment", amount: 20000, fee: 160, net: 19840, source: { id: "py_a", payment_intent: "pi_ach" } },
  { id: "txn_l", type: "payment", amount: 9700, fee: 0, net: 9700, source: { id: "py_legacy", payment_intent: null, source_transfer: "tr_1" } },
  { id: "txn_x", type: "charge", amount: 1000, fee: 59, net: 941, source: { id: "ch_other", payment_intent: "pi_not_ours" } },
  { id: "txn_r", type: "refund", amount: -1100, fee: 0, net: -1100, source: "re_1" },
  { id: "txn_po", type: "payout", amount: -54351, fee: 0, net: -54351, source: "po_1" },
];
const LISTED_NET = LISTING.filter((b) => b.type !== "payout").reduce((s, b) => s + b.net, 0);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  db = new MemoryDirectus({ stripe_payouts: ["stripe_payout_id"], payment_transactions: ["stripe_payment_intent_id"], ...LEDGER_UNIQUE });
  db.seed("hoa_organizations", [{ id: ORG, name: "Oak Court", stripe_connect_account_id: ACCT, payments_test_mode: true }]);
  db.seed("bank_accounts", [
    { id: BANK, organization: ORG, mask: "6789", receives_payments: true },
    { id: "bank-other", organization: ORG, mask: "1111", receives_payments: false },
  ]);
  db.seed("payment_transactions", [
    { id: "tx-card", organization: ORG, status: "succeeded", amount: 257.75, stripe_payment_intent_id: "pi_card", payout: null },
    { id: "tx-ach", organization: ORG, status: "succeeded", amount: 200, stripe_payment_intent_id: "pi_ach", payout: null },
    { id: "tx-legacy", organization: ORG, status: "succeeded", amount: 100, stripe_payment_intent_id: "pi_legacy", payout: null },
  ]);
  btList.mockResolvedValue({ data: LISTING, has_more: false });
  transfersRetrieve.mockResolvedValue({ id: "tr_1", source_transaction: { id: "ch_platform", payment_intent: "pi_legacy" } });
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
  vi.stubGlobal("openAutoSupportRequest", vi.fn(async () => null));
  vi.stubGlobal("notifyUsers", notifyUsers);
  vi.stubGlobal("paymentStaffUserIds", vi.fn(async () => ["user-treasurer"]));
});

describe("payout.* — stored once", () => {
  it("created, updated, replayed: one row, the bank account by last 4, nothing written on a replay", async () => {
    await deliver("payout.created", payout());
    await deliver("payout.updated", payout({ status: "in_transit" }));
    // A new event about the same payout (new id): the handler writes nothing; only the ledger does.
    const handlerWrites = () => db.ops.filter((o: any) => o.op !== "readItems" && o.collection !== "stripe_webhook_events").length;
    const writes = handlerWrites();
    await deliver("payout.updated", payout({ status: "in_transit" }));
    expect(handlerWrites()).toBe(writes);

    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      organization: ORG,
      stripe_payout_id: "po_1",
      stripe_account: ACCT,
      amount: 543.51,
      status: "in_transit",
      arrival_date: "2025-12-16",
      automatic: true,
      destination_last4: "6789",
      bank_account: BANK,
      livemode: false,
    });
    // Last 4 read once; not itemised before it is paid.
    expect(extRetrieve).toHaveBeenCalledTimes(1);
    expect(btList).not.toHaveBeenCalled();
  });

  it("an older event after paid keeps paid", async () => {
    await deliver("payout.paid", payout({ status: "paid" }));
    await deliver("payout.created", payout({ status: "pending" }));
    expect(rows()[0]!.status).toBe("paid");
  });

  it("a platform payout (no account) and an account no community has store nothing", async () => {
    await deliver("payout.paid", payout({ status: "paid" }), null);
    await deliver("payout.paid", payout({ status: "paid" }), "acct_stranger");
    expect(rows()).toHaveLength(0);
  });
});

describe("payout.paid — itemised", () => {
  it("names direct ch_ and py_ and legacy py_ payments, sets their payout in one write, keeps the rest as items; replay reads Stripe once", async () => {
    await deliver("payout.paid", payout({ status: "paid" }));
    await deliver("payout.paid", payout({ status: "paid" }));

    expect(btList).toHaveBeenCalledTimes(1);
    expect(btList.mock.calls[0]).toEqual([{ payout: "po_1", limit: 100, expand: ["data.source"] }, { stripeAccount: ACCT }]);
    // The legacy py_ followed its transfer on the platform.
    expect(transfersRetrieve).toHaveBeenCalledWith("tr_1", { expand: ["source_transaction"] });

    const row = rows()[0]!;
    expect(txns().map((t) => t.payout)).toEqual([row.id, row.id, row.id]);
    expect(db.ops.filter((o: any) => o.op === "updateItems" && o.collection === "payment_transactions")).toHaveLength(1);
    expect(row).toMatchObject({ gross: 554.75, fees: 9.65, refunds: -11, other: 9.41 });
    expect(row.items).toEqual([
      { type: "refund", amount: -11, cents: -1100, ref: "re_1", bt: "txn_r" },
      // Worth nothing: says the legacy payment was a destination charge (books rule 17).
      { type: "destination_payment", amount: 0, cents: 0, ref: "tx-legacy", bt: "" },
      { type: "unbooked_payment", amount: 9.41, cents: 941, ref: "ch_other", bt: "txn_x" },
    ]);
    expect(row.items_read_at).toBeTruthy();
    expect(LISTED_NET).toBe(54351);

    // Books rule 14 reads the stored row as whole.
    const r14 = checkBooks({ charges: [], transactions: [], allocations: [], funds: [], expenses: [], transfers: [], payouts: rows() as never }, { mode: "test" }).rules.find((x) => x.rule === 14)!;
    expect(r14).toMatchObject({ ok: true, checked: 1 });
  });

  it("a py_ without an expanded source is read on the connected account", async () => {
    btList.mockResolvedValue({ data: [{ id: "txn_a", type: "payment", amount: 20000, fee: 160, net: 19840, source: "py_a" }], has_more: false });
    chargesRetrieve.mockResolvedValue({ id: "py_a", payment_intent: "pi_ach" });
    await deliver("payout.paid", payout({ status: "paid", amount: 19840 }));
    expect(chargesRetrieve).toHaveBeenCalledWith("py_a", {}, { stripeAccount: ACCT });
    expect(db.one("payment_transactions", "tx-ach")!.payout).toBe(rows()[0]!.id);
  });

  it("a paid payout Stripe is still reconciling waits, then payout.reconciliation_completed itemises it once", async () => {
    await deliver("payout.paid", payout({ status: "paid", reconciliation_status: "in_progress" }));
    expect(rows()[0]).toMatchObject({ status: "paid" });
    expect(rows()[0]!.items_read_at ?? null).toBeNull();
    expect(btList).not.toHaveBeenCalled();
    expect(txns().map((t) => t.payout)).toEqual([null, null, null]);

    await deliver("payout.reconciliation_completed", payout({ status: "paid", reconciliation_status: "completed" }));
    await deliver("payout.reconciliation_completed", payout({ status: "paid", reconciliation_status: "completed" }));
    expect(btList).toHaveBeenCalledTimes(1);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.items_read_at).toBeTruthy();
    expect(txns().map((t) => t.payout)).toEqual([rows()[0]!.id, rows()[0]!.id, rows()[0]!.id]);
  });

  it("a paid payout already reconciled is itemised on payout.paid, as before", async () => {
    await deliver("payout.paid", payout({ status: "paid", reconciliation_status: "completed" }));
    expect(btList).toHaveBeenCalledTimes(1);
    expect(rows()[0]!.items_read_at).toBeTruthy();
  });

  it("a manual payout is stored but not itemised", async () => {
    await deliver("payout.paid", payout({ status: "paid", automatic: false }));
    expect(rows()[0]).toMatchObject({ status: "paid", automatic: false });
    expect(rows()[0]!.items_read_at ?? null).toBeNull();
    expect(btList).not.toHaveBeenCalled();
  });
});

describe("payout.failed", () => {
  it("stores the failure and tells the treasurer once", async () => {
    await deliver("payout.failed", payout({ status: "failed", failure_message: "The bank account has been closed." }));
    await deliver("payout.failed", payout({ status: "failed", failure_message: "The bank account has been closed." }));
    expect(rows()[0]).toMatchObject({ status: "failed", failure_message: "The bank account has been closed." });
    expect(notifyUsers).toHaveBeenCalledTimes(1);
    expect((notifyUsers.mock.calls[0] as any)[0]).toMatchObject({ organizationId: ORG, recipientUserIds: ["user-treasurer"], subject: "A payout to your bank failed" });
  });
});
