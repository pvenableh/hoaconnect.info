// POST /api/org/money/quote (docs/spec-payments-exact.md §1.2, §1.3 card funding).
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { resetAccountingLeadCache } from "#core/server/utils/quickbooks";

vi.mock("@directus/sdk", () => ({
  readItem: () => ({}),
  readItems: () => ({}),
  updateItem: () => ({}),
}));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const readSavedMethod = vi.fn();
vi.mock("#core/server/utils/connected-customer", () => ({ readSavedMethod: (...a: unknown[]) => readSavedMethod(...a) }));

const handler = (await import("#core/server/api/org/money/quote.post")).default as (event: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const DUES = "33333333-3333-4333-8333-333333333333";
const OTHER = "66666666-6666-4666-8666-666666666666";
const event = {} as H3Event;

let body: Record<string, any>;
let lead: boolean;
let pending: any[];
let funding: string;
let intent: Record<string, any>;
let requireModule: ReturnType<typeof vi.fn>;
const pmRetrieve = vi.fn();
const piRetrieve = vi.fn();
const piUpdate = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  resetAccountingLeadCache();
  lead = false;
  pending = [];
  funding = "credit";
  body = { organizationId: ORG, chargeIds: [DUES], method: "card" };
  intent = {
    id: "pi_1",
    status: "requires_payment_method",
    amount: 25750,
    transfer_data: { destination: "acct_org" },
    metadata: { organization_id: ORG, member_id: MEMBER, charge_ids: DUES },
  };
  requireModule = vi.fn(async () => undefined);
  pmRetrieve.mockImplementation(async () => ({ id: "pm_1", card: { funding } }));
  piRetrieve.mockImplementation(async () => intent);
  piUpdate.mockImplementation(async (_id: string, p: any) => ({ ...intent, amount: p.amount }));

  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("requireMembership", async () => ({ isMember: true, memberId: MEMBER }));
  vi.stubGlobal("requireModule", requireModule);
  vi.stubGlobal("isDemoOrg", async () => false);
  vi.stubGlobal("getStripeFor", async () => ({ mode: "test", stripe: {
    paymentMethods: { retrieve: pmRetrieve },
    paymentIntents: { retrieve: piRetrieve, update: piUpdate },
  } }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => ({
    ...(specs.__quickbooks_lead ? { __quickbooks_lead: lead ? [{ id: "l" }] : [] } : {}),
    charges: [{ id: DUES, title: "December dues", status: "active", source: "manual", amount: "250.00", amount_paid: "0", due_date: "2026-12-01", request_type: "dues", date_created: "2026-11-01", fund: "op" }],
    allocations: [],
    pending,
    operating: [{ id: "op" }],
    org: [{ id: ORG, allocation_order: null, state: "OR", stripe_connect_account_id: "acct_org", connect_charges_enabled: true, payment_instructions: "  Cheque to the HOA, PO Box 1.  " }],
  }));
});

describe("POST /api/org/money/quote", () => {
  it("returns the quote in cents", async () => {
    const res = await handler(event);
    expect(res.quote).toMatchObject({ subtotalCents: 25000, feeCents: 750, totalCents: 25750, feeReason: "owner_pays" });
    expect(res.cardFunding).toBe("unknown");
    expect(pmRetrieve).not.toHaveBeenCalled();
  });

  it("refuses a charge with a bank payment on its way (409 on_its_way, review 1.9)", async () => {
    pending = [{ status: "pending", payment_request: null, metadata: { charge_ids: DUES } }];
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "on_its_way", chargeId: DUES } });
  });

  it("carries the community's payment instructions: the no-fee way to pay", async () => {
    const res = await handler(event);
    expect(res.paymentInstructions).toBe("Cheque to the HOA, PO Box 1.");
  });

  it("a debit card (read from Stripe) carries no fee", async () => {
    funding = "debit";
    body.paymentMethodId = "pm_1";
    const res = await handler(event);
    // Read where the sheet made it: the community's connected account (D-1).
    expect(pmRetrieve).toHaveBeenCalledWith("pm_1", undefined, { stripeAccount: "acct_org" });
    expect(res.cardFunding).toBe("debit");
    expect(res.quote).toMatchObject({ feeCents: 0, totalCents: 25000, feeReason: "card_not_surchargeable" });
  });

  it("re-prices the member's own intent down to the debit total before confirm", async () => {
    funding = "debit";
    body.paymentMethodId = "pm_1";
    body.paymentIntentId = "pi_1";
    const res = await handler(event);
    // A direct charge: the platform keeps the owner's fee less Stripe's cost, here nothing.
    expect(piUpdate).toHaveBeenCalledWith("pi_1", expect.objectContaining({ amount: 25000, application_fee_amount: 0 }), { stripeAccount: "acct_org" });
    expect(piUpdate.mock.calls[0]![1].metadata).toMatchObject({ convenience_fee_cents: "0", card_funding: "debit" });
    expect(res.intentAmountCents).toBe(25000);
  });

  it("leaves a credit-card intent that already matches", async () => {
    body.paymentMethodId = "pm_1";
    body.paymentIntentId = "pi_1";
    const res = await handler(event);
    expect(piUpdate).not.toHaveBeenCalled();
    expect(res.intentAmountCents).toBe(25750);
  });

  it("refuses an intent that is not this member's payment for these charges", async () => {
    body.paymentMethodId = "pm_1";
    body.paymentIntentId = "pi_1";
    intent.metadata = { ...intent.metadata, member_id: "someone-else" };
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(piUpdate).not.toHaveBeenCalled();
  });

  it("a charge that is not the member's is 404 foreign_charge", async () => {
    body.chargeIds = [OTHER];
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404, data: { reason: "foreign_charge" } });
  });

  it("refuses while QuickBooks leads, and with the module off before reading", async () => {
    lead = true;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_leads" } });
    requireModule.mockRejectedValueOnce(Object.assign(new Error("off"), { statusCode: 404 }));
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("options: two methods priced from one batched read", async () => {
    const read = vi.fn((globalThis as any).readItemsBatch);
    vi.stubGlobal("readItemsBatch", read);
    delete body.method;
    body.options = [{ method: "us_bank_account" }, { method: "card" }];
    body.sheetId = "77777777-7777-4777-8777-777777777777";
    const res = await handler(event);
    expect(res.quotes.map((q: any) => [q.method, q.quote.totalCents])).toEqual([
      ["us_bank_account", 25300],
      ["card", 25750],
    ]);
    expect(res.cardPercentBps).toBe(300);
    expect(res.paymentInstructions).toBe("Cheque to the HOA, PO Box 1.");
    expect(read).toHaveBeenCalledTimes(1);
    delete body.options;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
  });

  it("options: a saved method that is gone is left out; the wallets get the account and mode", async () => {
    const GONE = "88888888-8888-4888-8888-888888888888";
    const HERE = "99999999-9999-4999-8999-999999999999";
    vi.stubGlobal("getTypedDirectus", () => ({}));
    readSavedMethod.mockImplementation(async (_s: unknown, _d: unknown, i: { savedMethodId: string }) => {
      if (i.savedMethodId === GONE) throw Object.assign(new Error("gone"), { data: { reason: "saved_method_missing" } });
      return { type: "card", funding: "debit" };
    });
    delete body.method;
    body.options = [{ method: "card" }, { savedMethodId: GONE }, { savedMethodId: HERE }];
    const res = await handler(event);
    expect(res.quotes.map((q: any) => q.savedMethodId ?? q.method)).toEqual(["card", HERE]);
    expect(res.quotes[1].cardFunding).toBe("debit");
    expect(res).toMatchObject({ connectAccountId: "acct_org", livemode: false });
  });

  it("refuses a bad body and the demo", async () => {
    body.method = "cash";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    body.method = "card";
    vi.stubGlobal("isDemoOrg", async () => true);
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 });
  });
});
