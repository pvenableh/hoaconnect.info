// Money-path tests for POST /api/stripe/paymentintent — the endpoint that
// creates every resident charge. The dues path is priced by the server through
// the quote (docs/spec-payments-exact.md §1.3): charge ids and a method in, the
// quote's total charged, its metadata written, an idempotency key, the
// application fee per §1.1 rule 7 (the 2% is gone), and a total the sheet
// showed that differs refused with 409 quote_changed. The non-dues path keeps
// taking the body's amount.
//
// Nitro auto-imports are stubbed as globals and the Stripe SDK is mocked, so
// the handler runs as a plain function with no Nuxt/Stripe/Directus runtime.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals } from "./support/stripe-mode-globals";
import { resetAccountingLeadCache } from "#core/server/utils/quickbooks";

const { paymentIntentsCreate, paymentIntentsRetrieve, paymentIntentsUpdate, stripeKeys } = vi.hoisted(() => ({
  paymentIntentsCreate: vi.fn(),
  paymentIntentsRetrieve: vi.fn(),
  paymentIntentsUpdate: vi.fn(),
  stripeKeys: [] as string[],
}));

vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any, key: string) {
    stripeKeys.push(key);
    this.paymentIntents = { create: paymentIntentsCreate, retrieve: paymentIntentsRetrieve, update: paymentIntentsUpdate };
  }
  (MockStripe as any).errors = { StripeError };
  return { default: MockStripe };
});

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query?: unknown) => ({ cmd: "readItem", collection, id, query }),
  readItems: (collection: string, query?: any) => ({ cmd: "readItems", collection, query }),
  updateItem: () => ({ cmd: "updateItem" }),
}));

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const handler = (await import("#core/server/api/stripe/paymentintent.post")).default as (event: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "44444444-4444-4444-8444-444444444444";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const OWNER = "55555555-5555-4555-8555-555555555555";
const DUES = "33333333-3333-4333-8333-333333333333";
const ROOF = "34343434-3434-4343-8343-343434343434";
const MIRRORED = "77777777-7777-4777-8777-777777777777";
const THEIRS = "66666666-6666-4666-8666-666666666666";
const event = {} as H3Event;

type Row = Record<string, any>;
let rows: Row[];
let allocations: Row[];
let org: Row;
let lead: boolean;
let billing: boolean;
let body: Record<string, any>;
let directusRequest: ReturnType<typeof vi.fn>;
let readItemsBatch: ReturnType<typeof vi.fn>;
let requireModule: ReturnType<typeof vi.fn>;

const created = (i = 0) => paymentIntentsCreate.mock.calls[i]![0] as Record<string, any>;
const opts = (i = 0) => paymentIntentsCreate.mock.calls[i]![1] as { idempotencyKey?: string } | undefined;

/** The `_eq` a filter's `_and` puts on one field. */
const eqIn = (filter: any, field: string): string | undefined =>
  (filter?._and ?? [filter]).map((f: any) => f?.[field]?._eq).find((v: unknown) => v != null);

beforeEach(() => {
  vi.clearAllMocks();
  stripeKeys.length = 0;
  resetAccountingLeadCache();
  lead = false;
  billing = true;
  rows = [
    { id: DUES, member: MEMBER, title: "December dues", status: "active", source: "manual", amount: "250.00", amount_paid: "0", due_date: "2026-12-01", request_type: "dues", date_created: "2026-11-01", fund: "op" },
    { id: ROOF, member: MEMBER, title: "Roof assessment", status: "overdue", source: "manual", amount: "400.00", amount_paid: "100.00", due_date: "2026-11-15", request_type: "special_assessment", date_created: "2026-10-01", fund: { id: "reserve" } },
    { id: MIRRORED, member: MEMBER, title: "QBO invoice", status: "active", source: "quickbooks", amount: "50.00", amount_paid: "0", due_date: "2026-12-20", request_type: "dues", date_created: "2026-11-02", fund: null },
    { id: THEIRS, member: OWNER, unit: "u-201", title: "Owner dues", status: "active", source: "manual", amount: "200.00", amount_paid: "0", due_date: "2026-12-01", request_type: "dues", date_created: "2026-11-01", fund: "op" },
  ];
  allocations = [];
  org = { id: ORG, allocation_order: null, state: "OR", stripe_connect_account_id: "acct_org", connect_charges_enabled: true };
  body = {
    email: "resident@example.com",
    organizationId: ORG,
    chargeIds: [DUES],
    method: "us_bank_account",
    routeDuesToConnect: true,
  };

  readItemsBatch = vi.fn(async (specs: Record<string, any>) => {
    const out: Record<string, any[]> = {};
    if (specs.__quickbooks_lead) out.__quickbooks_lead = lead ? [{ id: "link-1" }] : [];
    if (specs.charges) {
      const f = specs.charges.filter;
      const member = eqIn(f, "member");
      const id = eqIn(f, "id");
      out.charges = rows.filter((r) => (!member || r.member === member) && (!id || r.id === id));
    }
    if (specs.allocations) out.allocations = allocations.filter((a) => a.member === eqIn(specs.allocations.filter, "member"));
    if (specs.operating) out.operating = [{ id: "op" }];
    if (specs.org) out.org = [org];
    if (specs.links) out.links = [{ unit_id: "u-201", member_type: "representative", end_date: null, can_manage_billing: billing }];
    if (specs.household) out.household = [{ unit_id: { id: "u-201", unit_number: "201" }, member_type: "owner", is_primary_unit: true, member_id: { id: OWNER } }];
    return out;
  });
  directusRequest = vi.fn(async (op: any) => (op?.collection === "hoa_members" ? { first_name: "Sandra", last_name: "Reyes" } : null));
  requireModule = vi.fn(async () => undefined);
  paymentIntentsCreate.mockImplementation(async (p: any) => ({ id: "pi_1", client_secret: "pi_1_secret", amount: p.amount, currency: "usd" }));

  vi.stubGlobal("useRuntimeConfig", () => ({
    stripeSecretKeyTest: "sk_test_x",
    stripeSecretKeyLive: "sk_live_x",
    stripeConnectFeePercent: "50",
    public: { companyName: "HOA Connect" },
  }));
  vi.stubGlobal("isStripeLiveMode", () => false);
  stubStripeModeGlobals();
  vi.stubGlobal("STRIPE_API_VERSION", "2024-11-20.acacia");
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("isDemoOrg", async () => false);
  vi.stubGlobal("requireModule", requireModule);
  vi.stubGlobal("readItemsBatch", readItemsBatch);
  vi.stubGlobal("getTypedDirectus", () => ({ request: directusRequest }));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "u-dana" } }));
  vi.stubGlobal("requireMembership", async (_e: unknown, orgId: string) => {
    if (orgId !== ORG) throw Object.assign(new Error("not a member"), { statusCode: 403 });
    return { isMember: true, memberId: MEMBER };
  });
});

describe("the server prices dues", () => {
  it("charges the quote's total, not the browser's amount, and returns the quote", async () => {
    body.amount = 25755; // the legacy sheet's own total: ignored for dues
    const res = await handler(event);
    expect(created().amount).toBe(25300); // $250 + $3.00 bank fee
    expect(res.amount).toBe(25300);
    expect(res.quote).toMatchObject({ subtotalCents: 25000, feeCents: 300, totalCents: 25300 });
  });

  it("writes the quote's metadata for the webhook", async () => {
    await handler(event);
    expect(created().metadata).toMatchObject({
      organization_id: ORG,
      member_id: MEMBER,
      payment_request_id: DUES,
      charge_ids: DUES,
      subtotal_cents: "25000",
      convenience_fee_cents: "300",
      absorbed_fee_cents: "0",
      fee_payer: "owner",
      quote_version: "1",
    });
  });

  it("several charges across funds: one intent for all, charge_ids listed", async () => {
    body.chargeIds = [DUES, ROOF];
    const res = await handler(event);
    expect(created().amount).toBe(25000 + 30000 + 300);
    expect(created().metadata.charge_ids).toBe(`${DUES},${ROOF}`);
    expect(created().metadata.payment_request_id).toBe("");
    expect(res.quote.lines.map((l: any) => [l.chargeId, l.fundId, l.cents])).toEqual([
      [ROOF, "reserve", 30000],
      [DUES, "op", 25000],
    ]);
  });

  it("a partial amount", async () => {
    body.chargeIds = [DUES, ROOF];
    body.amountCents = 40000;
    await handler(event);
    expect(created().amount).toBe(40300);
    expect(created().metadata.subtotal_cents).toBe("40000");
  });

  it("held credit covering part lowers the amount; covering all is nothing to pay", async () => {
    body.chargeIds = [DUES];
    rows = rows.filter((r) => r.id === DUES);
    allocations = [{ member: MEMBER, payment_request: null, amount: "50.00" }];
    await handler(event);
    expect(created().amount).toBe(20300);

    allocations = [{ member: MEMBER, payment_request: null, amount: "250.00" }];
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400, data: { reason: "nothing_due" } });
    expect(paymentIntentsCreate).toHaveBeenCalledTimes(1);
  });

  it("card vs bank fee", async () => {
    body.method = "card";
    await handler(event);
    expect(created().amount).toBe(25750); // 3%
    expect(created().payment_method_types).toEqual(["card"]);
    body.method = "us_bank_account";
    await handler(event);
    expect(created(1).amount).toBe(25300);
    expect(created(1).payment_method_types).toEqual(["us_bank_account"]);
  });

  it("the legacy body (paymentRequestId + paymentType) still pays", async () => {
    body = { email: "resident@example.com", organizationId: ORG, paymentRequestId: DUES, paymentType: "card", amount: 25755, routeDuesToConnect: true };
    await handler(event);
    expect(created().amount).toBe(25750);
    expect(created().metadata).toMatchObject({ payment_request_id: DUES, charge_ids: DUES });
  });

  it("community in a banned state (CT, bank too): no fee", async () => {
    org.state = "CT";
    await handler(event);
    expect(created().amount).toBe(25000);
    expect(created().metadata).toMatchObject({ convenience_fee_cents: "0", absorbed_fee_cents: "200" });
  });
});

describe("the platform's share (rule 7)", () => {
  it("bank under $375: application fee is the owner's $3.00; STRIPE_CONNECT_FEE_PERCENT is not read", async () => {
    await handler(event);
    expect(created().transfer_data).toEqual({ destination: "acct_org" });
    expect(created().application_fee_amount).toBe(300);
    expect(created().metadata.platform_fee_percent).toBeUndefined();
  });

  it("card: the application fee covers Stripe's cost", async () => {
    body.method = "card";
    await handler(event);
    expect(created().application_fee_amount).toBe(777); // 2.9% of 25750 + 30
  });

  it("community absorbs: the application fee is Stripe's cost, taken from the association's transfer", async () => {
    vi.stubEnv("PAYMENT_FEE_FIELDS", "1");
    try {
      org.convenience_fee_payer = "community";
      await handler(event);
      expect(created().amount).toBe(25000);
      expect(created().application_fee_amount).toBe(200);
      expect(created().metadata).toMatchObject({ fee_payer: "community", absorbed_fee_cents: "200" });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("falls back to a platform charge when the org has no active connected account", async () => {
    org.connect_charges_enabled = false;
    await handler(event);
    expect(created().transfer_data).toBeUndefined();
    expect(created().application_fee_amount).toBeUndefined();
    expect(created().amount).toBe(25300);
  });
});

describe("one intent per payment", () => {
  it("replaying the same body uses the same idempotency key", async () => {
    await handler(event);
    await handler(event);
    const key = opts(0)?.idempotencyKey;
    expect(key).toMatch(new RegExp(`^pay:${ORG}:${MEMBER}:[0-9a-f]{40}:\\d+$`));
    expect(opts(1)?.idempotencyKey).toBe(key);
    expect(created(0)).toEqual(created(1));
  });

  it("a different charge set, amount or method is a different key", async () => {
    await handler(event);
    body.method = "card";
    await handler(event);
    body.chargeIds = [DUES, ROOF];
    await handler(event);
    const keys = new Set([0, 1, 2].map((i) => opts(i)?.idempotencyKey));
    expect(keys.size).toBe(3);
  });
});

// docs/spec-payments-owner.md §2.6: the sheet's nonce.
describe("the sheet's id", () => {
  const SHEET = "77777777-7777-4777-8777-777777777777";
  it("is part of the key, so another sheet never gets back this one's intent", async () => {
    body.sheetId = SHEET;
    await handler(event);
    await handler(event);
    body.sheetId = "88888888-8888-4888-8888-888888888888";
    await handler(event);
    expect(opts(1)?.idempotencyKey).toBe(opts(0)?.idempotencyKey);
    expect(opts(2)?.idempotencyKey).not.toBe(opts(0)?.idempotencyKey);
    expect(created(0).metadata.sheet_id).toBe(SHEET);
  });

  it("lets the same sheet change which charges its intent pays; another sheet cannot", async () => {
    paymentIntentsRetrieve.mockResolvedValue({ id: "pi_1", status: "requires_payment_method", metadata: { organization_id: ORG, member_id: MEMBER, charge_ids: DUES, sheet_id: SHEET } });
    paymentIntentsUpdate.mockImplementation(async (id: string, p: any) => ({ id, client_secret: "s", amount: p.amount, currency: "usd" }));
    body.paymentIntentId = "pi_1";
    body.chargeIds = [DUES, ROOF];
    body.sheetId = SHEET;
    await handler(event);
    expect(paymentIntentsUpdate.mock.calls[0]![1].metadata.charge_ids).toBe(`${DUES},${ROOF}`);
    body.sheetId = "88888888-8888-4888-8888-888888888888";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("refusals", () => {
  it("a tampered total is 409 quote_changed with the server's quote, and no intent", async () => {
    body.quoteTotalCents = 100;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "quote_changed", quote: { totalCents: 25300 } } });
    expect(paymentIntentsCreate).not.toHaveBeenCalled();
    body.quoteTotalCents = 25300;
    await handler(event);
    expect(created().amount).toBe(25300);
  });

  it("a charge id that is not the caller's open charge is 404", async () => {
    body.chargeIds = [DUES, THEIRS];
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404, data: { reason: "foreign_charge" } });
    expect(paymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("a charge mirrored from QuickBooks is 409 quickbooks_mirrored", async () => {
    body.chargeIds = [MIRRORED];
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_mirrored" } });
    expect(paymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("every community charge while QuickBooks leads, inside the one batched read", async () => {
    lead = true;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_leads" } });
    expect(readItemsBatch).toHaveBeenCalledTimes(1);
    expect(paymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("module off before any read", async () => {
    requireModule.mockRejectedValueOnce(Object.assign(new Error("module_off"), { statusCode: 404 }));
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(readItemsBatch).not.toHaveBeenCalled();
  });

  it("dues with no charge ids, or no method, are 400", async () => {
    delete body.chargeIds;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    body.chargeIds = [DUES];
    delete body.method;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(paymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("a demo org", async () => {
    vi.stubGlobal("isDemoOrg", async () => true);
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(paymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("an invalid email", async () => {
    body.email = "not-an-email";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("whose charge this is", () => {
  it("refuses an anonymous caller", async () => {
    vi.stubGlobal("requireUserSession", async () => {
      throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    });
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 401 });
    expect(paymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("refuses another community before reading anything", async () => {
    body.organizationId = OTHER_ORG;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(readItemsBatch).not.toHaveBeenCalled();
  });

  it("refuses paying as another member", async () => {
    body.memberId = "88888888-8888-4888-8888-888888888888";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(paymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("a representative pays the owner's charge: books to the owner and says who paid", async () => {
    body.chargeIds = [THEIRS];
    body.memberId = OWNER;
    await handler(event);
    expect(created().amount).toBe(20300);
    expect(created().metadata).toMatchObject({ member_id: OWNER, charge_ids: THEIRS, paid_by_member_id: MEMBER, paid_by_name: "Sandra Reyes" });
  });

  it("a representative with billing off is refused", async () => {
    billing = false;
    body.chargeIds = [THEIRS];
    body.memberId = OWNER;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(paymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("ignores client metadata and customer: the webhook's keys are the server's", async () => {
    body.metadata = { kind: "ai_credits", org_id: OTHER_ORG, credits: "10000000", organization_id: OTHER_ORG };
    body.customer = "cus_someone_else";
    await handler(event);
    expect(created().metadata.kind).toBeUndefined();
    expect(created().metadata.credits).toBeUndefined();
    expect(created().metadata.organization_id).toBe(ORG);
    expect(created().customer).toBeUndefined();
  });
});

describe("a payment that names no community charge", () => {
  beforeEach(() => {
    body = { amount: 1234, email: "resident@example.com", organizationId: ORG };
  });

  // It used to go to the platform's account with the community's ids, and the
  // webhook booked it as the member's credit there (review 1.9).
  it("is refused: nothing reaches Stripe", async () => {
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400, data: { reason: "no_charges" } });
    body.routeDuesToConnect = true;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(paymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("refuses with no organizationId", async () => {
    delete body.organizationId;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
  });
});

// Test mode per community (docs/spec-payments-exact.md §7, package 1.10): the
// key the route reaches is the community's mode, not the platform's.
describe("test mode per community", () => {
  const saved = { mode: process.env.STRIPE_MODE, fields: process.env.PAYMENT_FEE_FIELDS };
  const restore = () => {
    for (const [k, v] of [["STRIPE_MODE", saved.mode], ["PAYMENT_FEE_FIELDS", saved.fields]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  /** The org row stripeModeFor reads. */
  const withFlag = (flag: boolean | null) => {
    process.env.PAYMENT_FEE_FIELDS = "1";
    directusRequest.mockImplementation(async (op: any) =>
      op?.collection === "hoa_organizations" ? { payments_test_mode: flag } : op?.collection === "hoa_members" ? { first_name: "Sandra", last_name: "Reyes" } : null,
    );
  };

  it("a test community on a live platform never reaches the live key", async () => {
    process.env.STRIPE_MODE = "live";
    withFlag(true);
    try {
      const res = await handler(event);
      expect(stripeKeys).toEqual(["sk_test_x"]);
      expect(res.livemode).toBe(false);
    } finally {
      restore();
    }
  });

  it("a live community never reaches the test key", async () => {
    process.env.STRIPE_MODE = "live";
    withFlag(false);
    try {
      const res = await handler(event);
      expect(stripeKeys).toEqual(["sk_live_x"]);
      expect(res.livemode).toBe(true);
    } finally {
      restore();
    }
  });

  it("an unreadable flag charges nothing (fails closed, 503)", async () => {
    process.env.STRIPE_MODE = "live";
    process.env.PAYMENT_FEE_FIELDS = "1";
    directusRequest.mockImplementation(async (op: any) => {
      if (op?.collection === "hoa_organizations") throw new Error("Directus down");
      return null;
    });
    try {
      await expect(handler(event)).rejects.toMatchObject({ statusCode: 503 });
      expect(stripeKeys).toEqual([]);
      expect(paymentIntentsCreate).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

});

describe("one intent per sheet: the method changes, the intent is updated", () => {
  const existing = (over: Record<string, any> = {}) => ({
    id: "pi_1",
    status: "requires_payment_method",
    amount: 25000,
    transfer_data: { destination: "acct_org" },
    metadata: { organization_id: ORG, member_id: MEMBER, charge_ids: DUES },
    ...over,
  });
  beforeEach(() => {
    paymentIntentsRetrieve.mockResolvedValue(existing());
    paymentIntentsUpdate.mockImplementation(async (id: string, p: any) => ({ id, client_secret: `${id}_secret`, amount: p.amount, currency: "usd" }));
  });

  it("updates amount, fee, method and metadata on the intent it was given; creates nothing", async () => {
    body.paymentIntentId = "pi_1";
    body.method = "card";
    const res = await handler(event);
    expect(paymentIntentsCreate).not.toHaveBeenCalled();
    const [id, patch] = paymentIntentsUpdate.mock.calls[0]!;
    expect(id).toBe("pi_1");
    expect(patch.payment_method_types).toEqual(["card"]);
    expect(patch.amount).toBe(res.amount);
    expect(patch.metadata.charge_ids).toBe(DUES);
    expect(patch.application_fee_amount).toBeGreaterThanOrEqual(0);
    expect(res.id).toBe("pi_1");
  });

  it("another member's intent is 404, and nothing is updated", async () => {
    paymentIntentsRetrieve.mockResolvedValue(existing({ metadata: { organization_id: ORG, member_id: OWNER, charge_ids: DUES } }));
    body.paymentIntentId = "pi_1";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(paymentIntentsUpdate).not.toHaveBeenCalled();
  });

  it("an intent already confirmed is 409 intent_not_updatable", async () => {
    paymentIntentsRetrieve.mockResolvedValue(existing({ status: "processing" }));
    body.paymentIntentId = "pi_1";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "intent_not_updatable" } });
    expect(paymentIntentsUpdate).not.toHaveBeenCalled();
  });

  it("a stale total is still 409 quote_changed, before anything is touched", async () => {
    body.paymentIntentId = "pi_1";
    body.quoteTotalCents = 1;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "quote_changed" } });
    expect(paymentIntentsUpdate).not.toHaveBeenCalled();
  });
});
