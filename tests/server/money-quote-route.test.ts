// POST /api/org/money/quote (docs/spec-payments-exact.md §1.2, §1.3 card funding).
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { resetAccountingLeadCache } from "#core/server/utils/quickbooks";

// Interest up to the day (4.9a) has its own tests; here interest is off.
vi.mock("#core/server/utils/interest-to-date", () => ({ interestToDate: async (_o: string, _m: string, chargeIds: string[]) => ({ chargeIds, posted: [] }) }));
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
    org: [{ id: ORG, allocation_order: null, state: "OR", stripe_connect_account_id: "acct_org", connect_charges_enabled: true, payment_instructions: "  Check to the HOA, PO Box 1.  " }],
    // Pay ahead's rows (§2.9.3), read in the same batch only when asked for.
    ...(specs.schedules
      ? {
          schedules: [{ id: "sch", title: "Monthly dues", amount: "250.00", frequency: "monthly", cadence: "monthly", amount_source: "fixed", audience: { all: true }, generate_days_ahead: 14, start_date: "2026-01-01", end_date: null, last_generated_period: null, status: "active", fund: "op" }],
          funds: [{ id: "op", organization: ORG, kind: "operating", status: "active" }],
          links: [{ member_id: { id: MEMBER, status: "active" }, unit_id: { id: "u1" }, start_date: "2025-01-01", end_date: null, ownership_percentage: null, is_primary_unit: true, member_type: "owner", status: "active" }],
          windowCharges: [],
        }
      : {}),
  }));
});

describe("pay ahead (spec-payments-owner §2.9.3)", () => {
  it("prices 12 months with the ticked charge at one fee, and answers the choices", async () => {
    body = { organizationId: ORG, chargeIds: [DUES], method: "us_bank_account", aheadMonths: 12 };
    const res = await handler(event);
    expect(res.quote).toMatchObject({ subtotalCents: 25000 + 12 * 25000, feeCents: 500, totalCents: 325500 });
    expect(res.quote.lines.filter((l: any) => l.chargeId.startsWith("ahead:"))).toHaveLength(12);
    expect(res.payAhead).toMatchObject({ offered: [3, 6, 12], months: 12, cents: 300000 });
  });

  it("answers only the choices when nothing is ticked", async () => {
    body = { organizationId: ORG, chargeIds: [], aheadOffer: true, options: [{ method: "us_bank_account" }] };
    const res = await handler(event);
    expect(res).toMatchObject({ quotes: [], payAhead: { offered: [3, 6, 12], months: null } });
  });

  it("reads nothing extra when pay ahead is not asked for", async () => {
    const res = await handler(event);
    expect(res.payAhead).toBeUndefined();
  });

  it("refuses a different amount: pay ahead pays in full", async () => {
    body = { organizationId: ORG, chargeIds: [DUES], method: "us_bank_account", aheadMonths: 3, amountCents: 5000 };
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400, data: { reason: "ahead_in_full" } });
  });

  it("refuses months that make no charge", async () => {
    vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => ({
      charges: [], allocations: [], pending: [], operating: [{ id: "op" }],
      org: [{ id: ORG, stripe_connect_account_id: "acct_org", connect_charges_enabled: true }],
      ...(specs.schedules ? { schedules: [], funds: [], links: [], windowCharges: [] } : {}),
    }));
    body = { organizationId: ORG, chargeIds: [], method: "us_bank_account", aheadMonths: 6 };
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 422, data: { reason: "nothing_ahead" } });
  });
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
    expect(res.paymentInstructions).toBe("Check to the HOA, PO Box 1.");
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
    expect(res.paymentInstructions).toBe("Check to the HOA, PO Box 1.");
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

describe("a balance brought forward's fees part (spec-payments-desk §19.4, D-76)", () => {
  const FEES = "77777777-7777-4777-8777-777777777777";
  const asked: string[][] = [];
  beforeEach(() => {
    asked.length = 0;
    vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
      asked.push(specs.charges.fields);
      return {
        charges: [
          { id: DUES, title: "January dues", status: "overdue", source: "manual", amount: "250.00", amount_paid: "0", due_date: "2026-01-01", request_type: "monthly_dues", date_created: "2026-01-01", fund: "op", metadata: null },
          { id: FEES, title: "Balance brought forward, fees and interest", status: "active", source: "opening", amount: "60.00", amount_paid: "0", due_date: "2026-12-01", request_type: "balance_forward", date_created: "2026-12-01", fund: "op", metadata: { part: "fees", year: 2025 } },
        ],
        allocations: [],
        pending: [],
        operating: [{ id: "op" }],
        org: [{ id: ORG, allocation_order: "interest_first", state: "OR", stripe_connect_account_id: "acct_org", connect_charges_enabled: true }],
      };
    });
  });

  it("is read with its metadata and paid first", async () => {
    body = { organizationId: ORG, chargeIds: [DUES, FEES], method: "us_bank_account", amountCents: 10000 };
    const res = await handler(event);
    expect(asked[0]).toContain("metadata");
    expect(res.quote.lines.map((l: any) => [l.chargeId, l.cents, l.kind])).toEqual([[FEES, 6000, "late_fee"], [DUES, 4000, "charge"]]);
  });

  it("cannot be left out of a payment: it is pinned like a late fee", async () => {
    body = { organizationId: ORG, chargeIds: [DUES], method: "us_bank_account" };
    await expect(handler(event)).rejects.toMatchObject({ data: { reason: "pinned_missing" } });
  });
});
