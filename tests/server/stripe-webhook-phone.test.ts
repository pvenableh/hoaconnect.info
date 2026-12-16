// The phone add-ons on a subscription event (docs/spec-phone-line.md §11.4).
// Same harness as stripe-webhook.test.ts; Stripe and Directus are stubs.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";

const { constructEvent, subRetrieve } = vi.hoisted(() => ({ constructEvent: vi.fn(), subRetrieve: vi.fn() }));
vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any) {
    this.webhooks = { constructEvent };
    this.subscriptions = { retrieve: subRetrieve };
  }
  (MockStripe as any).errors = { StripeError };
  (MockStripe as any).webhooks = { constructEvent };
  return { default: MockStripe };
});
vi.mock("@directus/sdk", () => ({
  createItem: (collection: string, data: unknown) => ({ cmd: "createItem", collection, data }),
  createItems: (collection: string, data: unknown) => ({ cmd: "createItems", collection, data }),
  updateItem: (collection: string, id: string, data: unknown) => ({ cmd: "updateItem", collection, id, data }),
  readItems: (collection: string, query: unknown) => ({ cmd: "readItems", collection, query }),
  readItem: (collection: string, id: string, query?: unknown) => ({ cmd: "readItem", collection, id, query }),
}));
const applyPhoneAddonChange = vi.fn(async () => {});
vi.mock("#core/server/utils/phone-lifecycle", () => ({ applyPhoneAddonChange }));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const handler = (await import("#core/server/api/stripe/webhook.post")).default as (e: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
type Cmd = { cmd: string; collection: string; id?: string; data?: any };
let reads: Record<string, any[]>;
let directusRequest: ReturnType<typeof vi.fn>;

const sub = (items: Array<[string, string]>, status = "active") => ({
  id: "sub_1",
  object: "subscription",
  status,
  customer: "cus_org",
  metadata: { app: "hoaconnect", organization_id: ORG },
  items: { data: items.map(([id, interval]) => ({ price: { id, recurring: { interval } } })) },
});
/** `now` is the subscription as Stripe has it when asked; the event's own by default. */
const fire = async (type: string, object: unknown, now: unknown = object) => {
  subRetrieve.mockResolvedValue(now);
  constructEvent.mockReturnValue({ id: "evt_1", type, data: { object } });
  return handler({} as H3Event);
};
const written = () => (directusRequest.mock.calls.map(([c]) => c as Cmd).reverse().find((c) => c.cmd === "updateItem" && c.collection === "hoa_organizations") as Cmd | undefined)?.data;

const BAND: [string, string] = ["band_month", "month"];
const LINE: [string, string] = ["price_pl_m", "month"];
const VOICE: [string, string] = ["price_pv_m", "month"];
const STORAGE: [string, string] = ["price_storage_month", "month"];

const org = (over: Record<string, unknown> = {}) => ({
  id: ORG, name: "Harbor Court", subscription_status: "active", stripe_customer_id: "cus_org", stripe_subscription_id: "sub_1", ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  reads = { hoa_organizations: [org({ active_addons: { phone_line: true, phone_voice: true } })], billing_accounts: [] };
  directusRequest = vi.fn(async (cmd: Cmd) => {
    if (cmd.cmd === "readItems") return reads[cmd.collection] ?? [];
    if (cmd.cmd === "readItem") return (reads[cmd.collection] ?? [])[0] ?? null;
    return { id: "new-row" };
  });
  vi.stubGlobal("useRuntimeConfig", () => ({
    stripeSecretKeyTest: "sk_test_x",
    stripeSecretKeyLive: "",
    stripeAddonStoragePriceTest: "price_storage_month",
    stripeAddonPhoneLinePriceTest: "price_pl_m",
    stripeAddonPhoneVoicePriceTest: "price_pv_m",
    public: {},
  }));
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("STRIPE_API_VERSION", "2024-11-20.acacia");
  vi.stubGlobal("getHeader", () => "t=1,v1=sig");
  vi.stubGlobal("readRawBody", async () => "{}");
  vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets("whsec_x"));
  stubStripeModeGlobals();
  vi.stubGlobal("getTypedDirectus", () => ({ request: directusRequest }));
  vi.stubGlobal("notifySubscriptionActivated", vi.fn(async () => true));
  vi.stubGlobal("openAutoSupportRequest", vi.fn(async () => ({ id: "sr-1", created: true })));
});

describe("phone add-ons on a subscription event (§11.4)", () => {
  it("both items on: both keys on, and the lifecycle sees before and after", async () => {
    reads.hoa_organizations = [org({ active_addons: {} })];
    await fire("customer.subscription.updated", sub([BAND, LINE, VOICE]));
    expect(written()).toMatchObject({ active_addons: { phone_line: true, phone_voice: true } });
    expect(applyPhoneAddonChange).toHaveBeenCalledWith(ORG, {}, { phone_line: true, phone_voice: true });
  });

  it("a late event does not turn the line back on: the subscription is read as it is now", async () => {
    reads.hoa_organizations = [org({ active_addons: {} })];
    await fire("customer.subscription.updated", sub([BAND, LINE]), sub([BAND]));
    expect(subRetrieve).toHaveBeenCalledWith("sub_1");
    expect(written().active_addons).toEqual({});
    // Nor turn off one that has been paid for since.
    await fire("customer.subscription.updated", sub([BAND, LINE]), sub([BAND, LINE, VOICE]));
    expect(written().active_addons).toEqual({ phone_line: true, phone_voice: true });
    // Nor revive a subscription that has ended.
    await fire("customer.subscription.updated", sub([BAND, LINE]), sub([BAND, LINE], "canceled"));
    expect(written()).toMatchObject({ subscription_status: "canceled", active_addons: {} });
  });

  it("a failed write fails the event, so Stripe sends it again", async () => {
    const base = directusRequest.getMockImplementation()!;
    directusRequest.mockImplementation(async (cmd: Cmd) => {
      if (cmd.cmd === "updateItem" && cmd.collection === "hoa_organizations") throw new Error("directus down");
      return base(cmd);
    });
    await expect(fire("customer.subscription.deleted", sub([BAND, LINE], "canceled"))).rejects.toBeTruthy();
  });

  it("a free community keeps its phone keys; a leftover subscription must not cut the line", async () => {
    reads.hoa_organizations = [org({ is_free_account: true, active_addons: { phone_line: true } })];
    await fire("customer.subscription.updated", sub([BAND]));
    expect(written().active_addons).toEqual({ phone_line: true });
    await fire("customer.subscription.deleted", sub([BAND], "canceled"));
    expect(written().active_addons).toEqual({ phone_line: true });
  });

  it("a deleted, canceled or unpaid subscription turns both off", async () => {
    for (const [type, status] of [["customer.subscription.deleted", "canceled"], ["customer.subscription.updated", "canceled"], ["customer.subscription.updated", "unpaid"]]) {
      directusRequest.mockClear();
      applyPhoneAddonChange.mockClear();
      await fire(type!, sub([BAND, LINE, VOICE], status));
      expect(written().active_addons).toEqual({});
      expect(applyPhoneAddonChange).toHaveBeenCalledWith(ORG, { phone_line: true, phone_voice: true }, {});
    }
  });

  it("a voice item without a line item turns both off", async () => {
    await fire("customer.subscription.updated", sub([BAND, VOICE]));
    expect(written().active_addons).toEqual({});
  });

  it("past due keeps the line on, as does a trial", async () => {
    await fire("customer.subscription.updated", sub([BAND, LINE, VOICE], "past_due"));
    expect(written().active_addons).toEqual({ phone_line: true, phone_voice: true });
    await fire("customer.subscription.updated", sub([BAND, LINE], "trialing"));
    expect(written().active_addons).toEqual({ phone_line: true });
  });

  it("storage and connection add-ons are not affected", async () => {
    reads.hoa_organizations = [org({ active_addons: { extra_storage_100: true } })];
    await fire("customer.subscription.updated", sub([BAND, STORAGE]));
    expect(written().active_addons).toEqual({ extra_storage_100: true });
    await fire("customer.subscription.deleted", sub([BAND, STORAGE], "canceled"));
    expect(written().active_addons).toEqual({ extra_storage_100: true });
  });

  it("a replay calls nothing: before and after are equal", async () => {
    await fire("customer.subscription.updated", sub([BAND, LINE, VOICE]));
    expect(applyPhoneAddonChange).toHaveBeenCalledWith(ORG, { phone_line: true, phone_voice: true }, { phone_line: true, phone_voice: true });
  });
});
