/**
 * Opening the card form for an HOA Connect subscription must leave nothing
 * behind (docs/spec-saving-state.md §6), and a community never ends up with two
 * live subscriptions. Both routes that start one, on a stateful Stripe.
 *
 * Until 2026-12-15 the agency route saved the unpaid subscription on the account
 * and refused the next try because one was saved; the community route made
 * another payable subscription each time the form opened.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { MemoryDirectus } from "./support/memory-directus";
import { FakeStripe } from "./support/fake-stripe";

const h = vi.hoisted(() => ({ stripe: null as any, staff: false }));

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);
vi.mock("#core/server/utils/stripe", () => ({ getStripe: () => h.stripe, isStripeLiveMode: () => false }));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.message), e));

type Handler = (event: any) => Promise<any>;
const agency = (await import("#core/server/api/stripe/billing-account/subscribe.post")).default as unknown as Handler;
const community = (await import("#core/server/api/stripe/subscribe-band.post")).default as unknown as Handler;

const attach = (await import("#core/server/api/billing-account/attach-org.post")).default as unknown as Handler;

let db: MemoryDirectus;
let stripe: FakeStripe;
let seats = 2;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db = new MemoryDirectus();
  stripe = new FakeStripe();
  h.stripe = stripe;
  h.staff = false;
  seats = 2;
  db.seed("billing_accounts", [{ id: "owner-1", name: "Acme", subscription_status: "trial", status: "active", trial_ends_at: "2026-12-29T00:00:00Z", billing_cycle: "monthly", owner: { email: "a@example.com" } }]);
  db.seed("hoa_organizations", [{ id: "owner-1", name: "Harbor Court", subscription_status: "trial" }]);

  // Each request carries its own body: two can be in flight at once.
  vi.stubGlobal("readBody", async (e: any) => e.body);
  vi.stubGlobal("getStripe", () => stripe);
  vi.stubGlobal("getTypedDirectus", () => db);
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { agencyPriceIdMonthly: "agency_m", agencyPriceIdYearly: "agency_y" } }));
  vi.stubGlobal("requireBillingAccountRole", async () => "owner");
  vi.stubGlobal("getPlatformActor", async () => (h.staff ? { role: "app_admin", permissions: [] } : null));
  vi.stubGlobal("getBillingAccount", async (id: string) => ({ ...db.one("billing_accounts", id) }));
  vi.stubGlobal("countActiveProperties", async () => seats);
  vi.stubGlobal("mapStripeStatus", (s: string) => (s === "incomplete" ? { subscription_status: "expired", status: "suspended" } : { subscription_status: "active", status: "active" }));
  vi.stubGlobal("findOrCreateAppCustomer", (s: FakeStripe, input: any, idempotencyKey?: string) => s.customers.create(input, { idempotencyKey }));
  vi.stubGlobal("requireAdminAccess", async () => undefined);
  vi.stubGlobal("requireUserSession", async () => ({ user: { email: "board@example.com" } }));
  const band = { slug: "mid", name: "Mid", price_monthly: 499, price_yearly: 4990, onboarding_fee: 0, stripe_price_id_monthly: "band_m", stripe_price_id_yearly: "band_y" };
  vi.stubGlobal("resolveBandForOrg", async () => ({ units: 60, band }));
  vi.stubGlobal("bandWithModePrices", async (b: unknown) => b);
});

const routes = [
  {
    name: "an agency billing account",
    key: "billing_account_id",
    table: "billing_accounts",
    open: (yearly = false, extra = {}) => agency({ body: { accountId: "owner-1", priceId: yearly ? "agency_y" : "agency_m", ...extra } } as any as H3Event),
  },
  {
    name: "a community on its band",
    key: "organization_id",
    table: "hoa_organizations",
    open: (yearly = false, extra = {}) => community({ body: { organizationId: "owner-1", interval: yearly ? "annual" : "monthly", onboarding: "none", ...extra } } as any as H3Event),
  },
];

describe.each(routes)("$name", ({ open, table, key }) => {
  const row = () => db.one(table, "owner-1")!;
  const seedSub = (status: string) =>
    stripe.subs.unshift({ id: "sub_old", customer: "cus_x", status, created: 1, metadata: { [key]: "owner-1" }, items: { data: [] }, pending_setup_intent: null, latest_invoice: { id: "in_old", status: "paid", payment_intent: null } });

  it("can leave the card form, come back the same day, and pay", async () => {
    const first = await open();
    const back = await open();
    expect(back.clientSecret).toBe(first.clientSecret);
    expect(stripe.subs).toHaveLength(1);
    stripe.pay(back.clientSecret);
    expect(stripe.live()).toHaveLength(1);
  });

  it("changes nothing but the Stripe customer on file until payment", async () => {
    const before = { ...row() };
    await open();
    const { stripe_customer_id, ...rest } = row();
    expect(stripe_customer_id).toBe("cus_1");
    expect(rest).toEqual(before);
  });

  it("can come back after Stripe expired the first attempt", async () => {
    const first = await open();
    stripe.expire(first.subscriptionId);
    const back = await open();
    expect(back.clientSecret).not.toBe(first.clientSecret);
    stripe.pay(back.clientSecret);
    expect(stripe.live()).toHaveLength(1);
  });

  it("can change the interval: the first form stops being payable", async () => {
    const monthly = await open();
    const yearly = await open(true);
    expect(yearly.clientSecret).not.toBe(monthly.clientSecret);
    expect(stripe.payable().map((s) => s.id)).toEqual([yearly.subscriptionId]);
    expect(stripe.sub(monthly.subscriptionId).metadata.replaced).toBe("true");
    expect(() => stripe.pay(monthly.clientSecret)).toThrow();
    stripe.pay(yearly.clientSecret);
    expect(stripe.live()).toHaveLength(1);
  });

  it("a double press or two tabs at once share one attempt", async () => {
    const [a, b] = await Promise.all([open(), open()]);
    expect(a.clientSecret).toBe(b.clientSecret);
    expect(stripe.subs).toHaveLength(1);
    expect(stripe.customersMade).toHaveLength(1);
  });

  it("two tabs at once on different intervals leave one that can be paid", async () => {
    await Promise.all([open(), open(true)]);
    expect(stripe.payable()).toHaveLength(1);
  });

  it("two tabs switching an open attempt at once leave one that can be paid", async () => {
    await open();
    await Promise.all([open(true), open(true), open()]);
    expect(stripe.payable().length).toBeLessThanOrEqual(1);
  });

  it("a payment landing while the other tab switches is kept, and the switch refused", async () => {
    const monthly = await open();
    stripe.beforeVoid = () => {
      stripe.beforeVoid = null;
      stripe.pay(monthly.clientSecret);
    };
    await expect(open(true)).rejects.toMatchObject({ statusCode: 409 });
    expect(stripe.live().map((s) => s.id)).toEqual([monthly.subscriptionId]);
    expect(stripe.payable()).toHaveLength(0);
  });

  it("refuses a second one once paid, though the webhook hasn't arrived", async () => {
    stripe.pay((await open()).clientSecret);
    await expect(open(true)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("already has an active subscription") });
    expect(stripe.subs).toHaveLength(1);
  });

  it("refuses while a bank payment is on its way", async () => {
    const first = await open();
    stripe.sub(first.subscriptionId).latest_invoice.payment_intent.status = "processing";
    await expect(open(true)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("on its way") });
    expect(stripe.subs).toHaveLength(1);
  });

  it.each([
    ["active", "already has an active subscription"],
    ["trialing", "already has a subscription on trial"],
    ["past_due", "payment is overdue"],
    ["unpaid", "payment is overdue"],
  ])("refuses a second one over a subscription that is %s", async (status, words) => {
    row().stripe_customer_id = "cus_x";
    seedSub(status);
    await expect(open()).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining(words) });
    expect(stripe.subs).toHaveLength(1);
  });

  it("can subscribe again after a canceled one", async () => {
    Object.assign(row(), { stripe_customer_id: "cus_x", stripe_subscription_id: "sub_old", subscription_status: "canceled" });
    seedSub("canceled");
    expect((await open()).clientSecret).toBeTruthy();
  });

  it("another owner's subscription on the same Stripe customer is neither counted nor touched", async () => {
    row().stripe_customer_id = "cus_x";
    seedSub("active");
    stripe.sub("sub_old").metadata = { [key]: "someone-else" };
    expect((await open()).clientSecret).toBeTruthy();
    expect(stripe.sub("sub_old").status).toBe("active");
  });

  it("a failure Stripe remembers under the key doesn't block the next try", async () => {
    const real = stripe.subs.unshift;
    let failed = false;
    stripe.subs.unshift = function (...args: any[]) {
      if (!failed) {
        failed = true;
        throw Object.assign(new Error("Stripe hiccup"), { type: "StripeAPIError", statusCode: 500 });
      }
      return real.apply(this, args);
    };
    await expect(open()).rejects.toThrow("Stripe hiccup");
    expect((await open()).clientSecret).toBeTruthy();
    expect(stripe.subs).toHaveLength(1);
  });
});

describe("agency only", () => {
  const open = routes[0]!.open;

  it("a property added in between is billed: the old attempt is replaced", async () => {
    await open();
    seats = 3;
    expect((await open()).seats).toBe(3);
    expect(stripe.payable()).toHaveLength(1);
  });

  it("a staff trial whose card was never entered opens the same card form again", async () => {
    h.staff = true;
    const first = await open(false, { trialDays: 30 });
    expect(first.type).toBe("setup_intent");
    expect((await open(false, { trialDays: 30 })).clientSecret).toBe(first.clientSecret);
    expect(stripe.subs).toHaveLength(1);
    expect(stripe.subs[0].params.trial_settings).toEqual({ end_behavior: { missing_payment_method: "cancel" } });
  });

  it("a staff trial with no card doesn't stop the customer paying, and is closed", async () => {
    h.staff = true;
    const trial = await open(false, { trialDays: 30 });
    h.staff = false;
    const paid = await open(true);
    expect(stripe.sub(trial.subscriptionId).status).toBe("canceled");
    stripe.pay(paid.clientSecret);
    expect(stripe.live()).toHaveLength(1);
  });

  it("a staff trial with its card in is a real one: a second is refused", async () => {
    h.staff = true;
    const trial = await open(false, { trialDays: 30 });
    stripe.enterCard(trial.subscriptionId);
    await expect(open(true)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("on trial") });
    expect(stripe.sub(trial.subscriptionId).status).toBe("trialing");
  });
});

describe("community only", () => {
  it("is refused while a billing account is paying for it", async () => {
    Object.assign(db.one("hoa_organizations", "owner-1")!, { billing_account: { id: "b1", stripe_subscription_id: "sub_b", subscription_status: "active" } });
    await expect(routes[1]!.open()).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("billing account") });
    expect(stripe.subs).toHaveLength(0);
  });

  it("moved under a billing account, can't pay from a card form left open", async () => {
    vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin: true }));
    vi.stubGlobal("syncBillingAccountSeats", async () => ({ seats: 1 }));
    const left = await routes[1]!.open();
    await attach({ body: { accountId: "owner-1", orgId: "owner-1" } });
    expect(stripe.payable()).toHaveLength(0);
    expect(() => stripe.pay(left.clientSecret)).toThrow();
  });
});
