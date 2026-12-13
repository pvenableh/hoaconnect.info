// The pay-link routes (docs/spec-pay-link.md §3, §4; §10 rows S1–S9, S13, S15, S17).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { resetAccountingLeadCache } from "#core/server/utils/quickbooks";
import { signPayToken } from "#core/shared/billing/pay-link-token";
import { resetPayLinkBudget } from "#core/server/utils/pay-links";

vi.mock("#core/server/utils/interest-to-date", () => ({ interestToDate: async (_o: string, _m: string, chargeIds: string[]) => ({ chargeIds, posted: [] }) }));
vi.mock("@directus/sdk", () => ({
  readItem: () => ({}),
  readItems: () => ({}),
  updateItem: (collection: string, id: string, data: unknown) => ({ op: "update", collection, id, data }),
  createItems: (collection: string, data: unknown) => ({ op: "create", collection, data }),
}));
const piCreate = vi.fn();
const piRetrieve = vi.fn();
const piUpdate = vi.fn();
const pmRetrieve = vi.fn();
vi.mock("#core/server/utils/stripe", () => ({
  getStripeForMode: () => ({ paymentIntents: { create: piCreate, retrieve: piRetrieve, update: piUpdate }, paymentMethods: { retrieve: pmRetrieve } }),
}));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const getHandler = (await import("#core/server/api/pay/[token].get")).default as (e: H3Event) => Promise<any>;
const intentHandler = (await import("#core/server/api/pay/[token]/intent.post")).default as (e: H3Event) => Promise<any>;
const quoteHandler = (await import("#core/server/api/pay/[token]/quote.post")).default as (e: H3Event) => Promise<any>;

const KEY = Buffer.alloc(32, 7);
const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const DUES = "33333333-3333-4333-8333-333333333333";
const LINK = "44444444-4444-4444-8444-444444444444";
const OTHER_CHARGE = "66666666-6666-4666-8666-666666666666";
const USER = "77777777-7777-4777-8777-777777777777";
const SHEET = "55555555-5555-4555-8555-555555555555";

const EXP = Math.floor(Date.now() / 1000) + 30 * 86_400;
const tokenFor = (linkId = LINK, exp = EXP, key = KEY) => signPayToken({ linkId, exp }, key);
const TOKEN = tokenFor();

let token: string;
let body: Record<string, any>;
let headers: Record<string, string>;
let respHeaders: Record<string, string>;
let ip: string;
let secret: string;
let linkRow: Record<string, any> | null;
let org: Record<string, any>;
let lead: boolean;
let charges: any[];
let reads: Array<Record<string, any>>;
let writes: any[];
let limits: Map<string, number>;

const event = {} as H3Event;

function orgRow() {
  return {
    id: ORG,
    name: "Oak Court HOA",
    slug: "oak-court",
    is_demo: false,
    modules: {},
    payments_test_mode: true,
    settings: { logo: "file-1", colors: [{ primary: "#336699" }] },
    // Never read by the route; here to prove nothing leaks if a read ever returned it.
    email: "board@oak.example",
    phone: "555-0100",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetAccountingLeadCache();
  resetPayLinkBudget();
  token = TOKEN;
  body = {};
  headers = { "content-type": "application/json" };
  respHeaders = {};
  ip = "203.0.113.9";
  secret = KEY.toString("base64");
  lead = false;
  reads = [];
  writes = [];
  limits = new Map();
  org = orgRow();
  linkRow = {
    id: LINK,
    expires_at: new Date(EXP * 1000).toISOString(),
    revoked_at: null,
    card_failures: null,
    opened_count: 2,
    get organization() {
      return org;
    },
    member: {
      id: MEMBER,
      status: "active",
      email: "jane.owner@example.com",
      user: { id: USER, email: "jane.user@example.com" },
      first_name: "Jane",
      last_name: "Owner",
      phone: "555-0199",
      mailing_address: "12 Elm St",
    },
  };
  charges = [
    { id: DUES, title: "December dues", status: "active", source: "schedule", amount: "250.00", amount_paid: "0", due_date: "2026-12-01", request_type: "monthly_dues", date_created: "2026-11-01", fund: "op", unit: "unit-1", member: MEMBER, metadata: null },
  ];
  piCreate.mockImplementation(async (o: any) => ({ id: "pi_new", client_secret: "pi_new_secret", status: "requires_payment_method", amount: o.amount, metadata: o.metadata }));

  vi.stubGlobal("useRuntimeConfig", () => ({ payLinkSecret: secret, payLinkSecretPrevious: "", public: { appUrl: "https://app.test", companyName: "HOA Connect" }, directus: { url: "https://d.test" } }));
  vi.stubGlobal("getRouterParam", () => token);
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("getRequestHeader", (_e: unknown, name: string) => headers[name.toLowerCase()]);
  vi.stubGlobal("getRequestURL", () => new URL("https://app.test/api/pay/x"));
  vi.stubGlobal("setResponseHeaders", (_e: unknown, h: Record<string, string>) => Object.assign(respHeaders, h));
  vi.stubGlobal("clientIp", () => ip);
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("rateLimit", (key: string, max: number) => {
    const n = (limits.get(key) ?? 0) + 1;
    limits.set(key, n);
    return n <= max;
  });
  vi.stubGlobal("getTypedDirectus", () => ({ request: async (op: any) => (writes.push(op), null) }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    reads.push(specs);
    if (specs.link) return { link: linkRow ? [linkRow] : [] };
    return {
      ...(specs.__quickbooks_lead ? { __quickbooks_lead: lead ? [{ id: "l" }] : [] } : {}),
      charges,
      allocations: [],
      pending: [],
      operating: [{ id: "op" }],
      org: [{ id: ORG, allocation_order: null, state: "OR", stripe_connect_account_id: "acct_org", connect_charges_enabled: true, payment_instructions: "Check to the HOA", ...org.__quote }],
      memberUnits: [{ unit_id: { id: "unit-1", unit_number: "201" }, is_primary_unit: true, end_date: null, status: "active" }],
      fundNames: [{ id: "op", name: "Operating" }],
    };
  });
});

const refusal = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error("expected a refusal");
    },
    (e: any) => ({ statusCode: e.statusCode, reason: e.data?.reason, data: e.data }),
  );

const intentBody = (over: Record<string, any> = {}) => ({ chargeIds: [DUES], method: "us_bank_account", quoteTotalCents: 25300, sheetId: SHEET, ...over });

describe("GET /api/pay/[token]", () => {
  it("answers the bill, with the no-store, no-referrer and noindex headers", async () => {
    const res = await getHandler(event);
    expect(res.community).toEqual({ name: "Oak Court HOA", logoUrl: "https://d.test/assets/file-1?width=200&format=png&fit=inside&quality=80", accent: "#336699", slug: "oak-court" });
    expect(res.units).toEqual(["Unit 201"]);
    expect(res.bills).toEqual([
      { key: expect.any(String), title: "December dues", unitLabel: "Unit 201", dueDate: "2026-12-01", state: "overdue", ticked: true, lines: [{ chargeId: DUES, title: "Operating", fundName: "Operating", cents: 25000, payable: true }] },
    ]);
    expect(res.quotes.us_bank_account).toMatchObject({ subtotalCents: 25000, totalCents: 25300 });
    expect(res.quotes.card).toMatchObject({ subtotalCents: 25000 });
    expect(res).toMatchObject({ testMode: true, livemode: false, connectAccountId: "acct_org", receiptOnFile: true, hasAccount: true, cardPaused: false, otherWays: "Check to the HOA" });
    expect(respHeaders).toMatchObject({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" });
  });

  it("with nothing due, prices the next bill that can be paid early, unticked", async () => {
    charges[0]!.due_date = "2099-01-01";
    const res = await getHandler(event);
    expect(res.bills).toEqual([expect.objectContaining({ state: "upcoming", ticked: false })]);
    expect(res.quotes.us_bank_account).toMatchObject({ subtotalCents: 25000, totalCents: 25300 });
    expect(res.quotes.card).toMatchObject({ subtotalCents: 25000 });
  });

  it("with nothing left to price, still says which way to pay has no fee: a state that bans a card fee", async () => {
    charges[0]!.amount_paid = "250.00";
    org.__quote = { state: "FL" };
    const res = await getHandler(event);
    expect(res.quotes).toEqual({ us_bank_account: null, card: null });
    expect(res.feeFree).toEqual({ us_bank_account: false, card: true });
  });

  it("a card fee the state allows is not fee-free; a priced quote decides when there is one", async () => {
    const res = await getHandler(event);
    expect(res.feeFree).toEqual({ us_bank_account: false, card: false });
    charges[0]!.amount_paid = "250.00";
    expect((await getHandler(event)).feeFree).toEqual({ us_bank_account: false, card: false });
  });

  it("leaks nothing about the person (S4): no name, email, phone, address, member, user or token", async () => {
    const json = JSON.stringify(await getHandler(event));
    for (const s of ["Jane", "Owner", "jane.owner@example.com", "jane.user@example.com", "555-0199", "12 Elm St", MEMBER, USER, TOKEN, "board@oak.example", "555-0100"]) {
      expect(json, s).not.toContain(s);
    }
  });

  it("reads twice (the row, then the household's batch), creates no intent and counts the open (S6)", async () => {
    await getHandler(event);
    expect(reads).toHaveLength(2);
    expect(piCreate).not.toHaveBeenCalled();
    expect(writes).toEqual([{ op: "update", collection: "pay_links", id: LINK, data: { opened_count: 3, last_opened_at: expect.any(String) } }]);
  });

  it("answers even when counting the open fails", async () => {
    vi.stubGlobal("getTypedDirectus", () => ({ request: async () => Promise.reject(new Error("down")) }));
    await expect(getHandler(event)).resolves.toMatchObject({ units: ["Unit 201"] });
  });
});

describe("§3.4 refusals, in order", () => {
  it("1. no secret: links are off, with no read", async () => {
    secret = "";
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 404, reason: "invalid" });
    secret = Buffer.alloc(16, 1).toString("base64");
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 404, reason: "invalid" });
    expect(reads).toHaveLength(0);
  });

  it("2. a tampered token is refused with no Directus request (S1, S13)", async () => {
    const b = Buffer.from(TOKEN, "base64url");
    b[5] = b[5]! ^ 1;
    token = b.toString("base64url");
    expect(await refusal(getHandler(event))).toEqual({ statusCode: 404, reason: "invalid", data: { reason: "invalid" } });
    token = tokenFor(LINK, EXP, Buffer.alloc(32, 9));
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 404, reason: "invalid" });
    token = "not-a-token";
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 404, reason: "invalid" });
    expect(reads).toHaveLength(0);
  });

  it("3. an unknown link and a revoked one answer the same (D-111)", async () => {
    linkRow = null;
    const unknown = await refusal(getHandler(event));
    linkRow = { id: LINK, expires_at: new Date(EXP * 1000).toISOString(), revoked_at: "2026-12-10T00:00:00Z", organization: org, member: { id: MEMBER } };
    const revoked = await refusal(getHandler(event));
    expect(unknown).toEqual({ statusCode: 404, reason: "invalid", data: { reason: "invalid" } });
    expect(revoked).toEqual(unknown);
  });

  it("3. a token whose expiry disagrees with its row is refused", async () => {
    token = tokenFor(LINK, EXP + 60);
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 404, reason: "invalid" });
  });

  it("4. an expired token is 410 and says whether a new link can be emailed", async () => {
    const old = Math.floor(Date.now() / 1000) - 86_400;
    token = tokenFor(LINK, old);
    linkRow!.expires_at = new Date(old * 1000).toISOString();
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 410, reason: "expired", data: { canResend: true } });
    expect(reads).toHaveLength(1);
    linkRow!.revoked_at = "2026-12-01T00:00:00Z";
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 410, reason: "expired", data: { canResend: false } });
  });

  it("5. a community that switched links off is 410 links_off, before the module check", async () => {
    org.modules = { pay_links: false, payments: false };
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 410, reason: "links_off" });
    expect(reads).toHaveLength(1);
  });

  it("6. Records level or payments off is 404 module_off (S17)", async () => {
    org.modules = { finance_level: "records" };
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 404, reason: "module_off" });
    org.modules = { payments: false };
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 404, reason: "module_off" });
  });

  it("7. QuickBooks-led is 409 quickbooks_leads (S17)", async () => {
    lead = true;
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 409, reason: "quickbooks_leads" });
  });

  it("8. the demo is 403 demo, after QuickBooks (S17)", async () => {
    org.is_demo = true;
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 403, reason: "demo" });
    lead = true;
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 409, reason: "quickbooks_leads" });
  });

  it("9. no live connected account is 409 not_collecting", async () => {
    org.__quote = { connect_charges_enabled: false };
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 409, reason: "not_collecting" });
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 400 });
    body = intentBody();
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 409, reason: "not_collecting" });
    expect(piCreate).not.toHaveBeenCalled();
  });

  it("10. a former member with nothing open is invalid; with something open they can still pay", async () => {
    linkRow!.member.status = "inactive";
    await expect(getHandler(event)).resolves.toMatchObject({ bills: [expect.objectContaining({ title: "December dues" })] });
    charges = [];
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 404, reason: "invalid" });
  });

  it("rows 5, 6, 7 and 9 name the community and its other ways to pay, and nothing of the household", async () => {
    org.payment_instructions = "Mail a check to PO Box 12.";
    const community = { community: { name: "Oak Court HOA", slug: "oak-court" }, otherWays: "Mail a check to PO Box 12." };
    const check = (r: any) => {
      expect(r.data).toMatchObject(community);
      expect(Object.keys(r.data).sort()).toEqual(["community", "otherWays", "reason"]);
      expect(JSON.stringify(r)).not.toMatch(/Jane|jane|555-|Elm|22222222/);
    };
    org.modules = { pay_links: false };
    check(await refusal(getHandler(event)));
    org.modules = { payments: false };
    check(await refusal(getHandler(event)));
    org.modules = {};
    lead = true;
    check(await refusal(getHandler(event)));
    lead = false;
    org.__quote = { connect_charges_enabled: false };
    check(await refusal(getHandler(event)));
  });

  it("revocation takes effect on the next request; switching off needs no write (S9)", async () => {
    await getHandler(event);
    linkRow!.revoked_at = new Date().toISOString();
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 404, reason: "invalid" });
    linkRow!.revoked_at = null;
    org.modules = { pay_links: false };
    writes = [];
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 410, reason: "links_off" });
    expect(writes).toEqual([]);
  });
});

describe("rate limits (§4)", () => {
  it("spends the bad-token budget first: after 20 bad tokens even a good one is 429, with no read (S2, S13)", async () => {
    token = "x".repeat(50);
    for (let i = 0; i < 20; i++) await refusal(getHandler(event));
    token = TOKEN;
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 429, reason: "rate_limited" });
    expect(reads).toHaveLength(0);
    ip = "198.51.100.1";
    await expect(getHandler(event)).resolves.toBeTruthy();
  });

  it("limits GETs per IP (30 a minute)", async () => {
    for (let i = 0; i < 30; i++) await getHandler(event);
    expect(await refusal(getHandler(event))).toMatchObject({ statusCode: 429, reason: "rate_limited" });
  });

  it("limits intents per link (10 in 10 minutes)", async () => {
    body = intentBody();
    for (let i = 0; i < 10; i++) {
      ip = `192.0.2.${i}`;
      await intentHandler(event);
    }
    ip = "192.0.2.99";
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 429, reason: "rate_limited" });
  });
});

describe("POST /api/pay/[token]/intent", () => {
  it("makes a direct charge on the community's account for the link's household, through the shared quote", async () => {
    body = intentBody();
    const res = await intentHandler(event);
    expect(res).toMatchObject({ clientSecret: "pi_new_secret", id: "pi_new", connectAccountId: "acct_org", livemode: false, status: "requires_payment_method", quote: { totalCents: 25300 } });
    const [options, requestOptions] = piCreate.mock.calls[0]!;
    expect(requestOptions).toMatchObject({ stripeAccount: "acct_org", idempotencyKey: expect.stringMatching(/^pay:/) });
    expect(options).toMatchObject({ amount: 25300, payment_method_types: ["us_bank_account"], application_fee_amount: expect.any(Number) });
    expect(options.metadata).toMatchObject({ organization_id: ORG, member_id: MEMBER, charge_ids: DUES, paid_via: "pay_link", pay_link_id: LINK, charge_type: "direct", connect_account_id: "acct_org", sheet_id: SHEET });
    expect(options).not.toHaveProperty("receipt_email");
    expect(options).not.toHaveProperty("customer");
    expect(options).not.toHaveProperty("setup_future_usage");
    expect(options).not.toHaveProperty("transfer_data");
  });

  it("keeps an extra receipt address in the metadata only", async () => {
    body = intentBody({ receiptEmail: "Me@Example.com" });
    await intentHandler(event);
    const [options] = piCreate.mock.calls[0]!;
    expect(options.metadata.receipt_to).toBe("me@example.com");
    expect(options).not.toHaveProperty("receipt_email");
  });

  it("refuses a member id in the body: the household is the row's (S3)", async () => {
    body = intentBody({ memberId: "88888888-8888-4888-8888-888888888888" });
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 400 });
    expect(piCreate).not.toHaveBeenCalled();
  });

  it("refuses another household's charge as foreign (S3)", async () => {
    body = intentBody({ chargeIds: [OTHER_CHARGE] });
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 404, reason: "foreign_charge" });
    expect(piCreate).not.toHaveBeenCalled();
  });

  it("refuses pay ahead and saved methods (D-109)", async () => {
    body = intentBody({ aheadMonths: 3 });
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 400, reason: "ahead_not_on_link" });
    body = intentBody({ savedMethodId: "99999999-9999-4999-8999-999999999999" });
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 400, reason: "not_on_link" });
    body = intentBody({ saveMethod: true });
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 400, reason: "not_on_link" });
  });

  it("floors a different amount at $10 (S7)", async () => {
    body = intentBody({ amountCents: 900 });
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 400, reason: "amount_too_small" });
  });

  it("pauses cards after three failures in a day, and keeps the bank open (S7)", async () => {
    linkRow!.card_failures = [0, 1, 2].map((h) => ({ at: new Date(Date.now() - h * 3_600_000).toISOString() }));
    body = intentBody({ method: "card" });
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 429, reason: "card_paused" });
    body = intentBody();
    await expect(intentHandler(event)).resolves.toMatchObject({ id: "pi_new" });
  });

  it("refuses a total that moved", async () => {
    body = intentBody({ quoteTotalCents: 100 });
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 409, reason: "quote_changed" });
  });

  it("refuses a foreign Origin and a body that is not JSON (S15)", async () => {
    body = intentBody();
    headers.origin = "https://evil.example";
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 403 });
    headers = { "content-type": "text/plain" };
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 403 });
    headers = { "content-type": "application/json", origin: "https://app.test" };
    await expect(intentHandler(event)).resolves.toMatchObject({ id: "pi_new" });
  });

  it("refuses a tampered token before any read", async () => {
    body = intentBody();
    token = tokenFor(LINK, EXP, Buffer.alloc(32, 9));
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 404, reason: "invalid" });
    expect(reads).toHaveLength(0);
  });

  it("updates only an intent this link made", async () => {
    piRetrieve.mockResolvedValue({ id: "pi_old", status: "requires_payment_method", metadata: { organization_id: ORG, member_id: MEMBER, charge_ids: DUES, sheet_id: SHEET } });
    body = intentBody({ paymentIntentId: "pi_old" });
    expect(await refusal(intentHandler(event))).toMatchObject({ statusCode: 404 });
    piRetrieve.mockResolvedValue({ id: "pi_old", status: "requires_payment_method", metadata: { organization_id: ORG, member_id: MEMBER, charge_ids: DUES, sheet_id: SHEET, pay_link_id: LINK } });
    piUpdate.mockResolvedValue({ id: "pi_old", client_secret: "s", status: "requires_payment_method" });
    await expect(intentHandler(event)).resolves.toMatchObject({ id: "pi_old" });
    expect(piUpdate.mock.calls[0]![1].metadata).toMatchObject({ paid_via: "pay_link", pay_link_id: LINK });
  });
});

describe("POST /api/pay/[token]/quote", () => {
  it("re-prices for the link's household", async () => {
    body = { chargeIds: [DUES], method: "card", sheetId: SHEET };
    const res = await quoteHandler(event);
    expect(res.quote).toMatchObject({ subtotalCents: 25000 });
    expect(res.cardFunding).toBe("unknown");
  });

  it("re-prices only this link's intent", async () => {
    pmRetrieve.mockResolvedValue({ card: { funding: "debit" } });
    piRetrieve.mockResolvedValue({ id: "pi_1", status: "requires_payment_method", amount: 1, metadata: { organization_id: ORG, member_id: MEMBER, charge_ids: DUES, sheet_id: SHEET } });
    body = { chargeIds: [DUES], method: "card", sheetId: SHEET, paymentMethodId: "pm_1", paymentIntentId: "pi_1" };
    expect(await refusal(quoteHandler(event))).toMatchObject({ statusCode: 404, reason: "invalid" });
    piRetrieve.mockResolvedValue({ id: "pi_1", status: "requires_payment_method", amount: 1, metadata: { organization_id: ORG, member_id: MEMBER, charge_ids: DUES, sheet_id: SHEET, pay_link_id: LINK } });
    piUpdate.mockResolvedValue({ amount: 25000 });
    await expect(quoteHandler(event)).resolves.toMatchObject({ cardFunding: "debit", intentAmountCents: 25000 });
  });

  it("a reprice to fewer charges unsets the charge_ids_N keys it no longer needs", async () => {
    piRetrieve.mockResolvedValue({ id: "pi_1", status: "requires_payment_method", amount: 1, metadata: { organization_id: ORG, member_id: MEMBER, charge_ids: "a,b", charge_ids_2: "c", charge_ids_3: "d", sheet_id: SHEET, pay_link_id: LINK } });
    piUpdate.mockResolvedValue({ amount: 25000 });
    body = { chargeIds: [DUES], method: "card", sheetId: SHEET, paymentIntentId: "pi_1" };
    await quoteHandler(event);
    expect(piUpdate.mock.calls[0]![1].metadata).toMatchObject({ charge_ids: DUES, charge_ids_2: "", charge_ids_3: "" });
  });

  it("refuses a strict-schema extra key", async () => {
    body = { chargeIds: [DUES], method: "card", sheetId: SHEET, organizationId: ORG };
    expect(await refusal(quoteHandler(event))).toMatchObject({ statusCode: 400 });
  });
});
