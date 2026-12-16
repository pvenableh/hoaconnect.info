/**
 * POST /api/org/phone/addon (docs/spec-phone-line.md §10.2, §10.3, §11.3).
 * Stripe is a stub: no real call, test or live.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query?: any) => ({ op: "readItem", collection, id, query }),
  readItems: (collection: string, query?: any) => ({ op: "readItems", collection, query }),
  updateItem: (collection: string, id: string, data: any) => ({ op: "updateItem", collection, id, data }),
}));
const stripe = {
  subscriptions: { retrieve: vi.fn() },
  subscriptionItems: { create: vi.fn(async () => ({})), del: vi.fn(async () => ({})) },
};
vi.mock("#core/server/utils/stripe", () => ({ getStripe: () => stripe }));
const applyPhoneAddonChange = vi.fn(async () => {});
vi.mock("#core/server/utils/phone-lifecycle", () => ({ applyPhoneAddonChange }));
const service = { phone: true, voice: true };
vi.mock("#core/server/utils/twilio-master", () => ({ isPhoneConfigured: () => service.phone }));
vi.mock("#core/server/utils/phone-voice", () => ({ voiceConfigured: () => service.voice }));
vi.mock("#core/server/utils/org-id", () => ({ resolveOrgId: async (i: any) => i.orgId ?? (i.slug === "oak" ? "org-1" : "") }));

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.statusMessage), e));
const route = (await import("#core/server/api/org/phone/addon.post")).default as unknown as (e: H3Event) => Promise<any>;

const event = {} as H3Event;
let body: Record<string, unknown>;
let org: Record<string, unknown>;
let writes: any[];
let admin: boolean;
let suspendedAt: string | null;

const subscription = (items: Array<[string, string]>) => ({
  id: "sub_1",
  items: { data: items.map(([id, interval], i) => ({ id: `si_${i}`, price: { id, recurring: { interval } } })) },
});

beforeEach(() => {
  body = { orgId: "org-1", addon: "phone_line", enabled: true };
  org = { id: "org-1", is_demo: false, is_free_account: false, stripe_subscription_id: "sub_1", active_addons: {} };
  writes = [];
  admin = true;
  service.phone = service.voice = true;
  suspendedAt = null;
  stripe.subscriptions.retrieve.mockReset();
  stripe.subscriptions.retrieve.mockResolvedValue(subscription([["band_month", "month"]]));
  stripe.subscriptionItems.create.mockClear();
  stripe.subscriptionItems.del.mockReset();
  stripe.subscriptionItems.del.mockResolvedValue({});
  applyPhoneAddonChange.mockClear();
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("useRuntimeConfig", () => ({
    stripeAddonPhoneLinePriceTest: "price_pl_m",
    stripeAddonPhoneLinePriceYearlyTest: "price_pl_y",
    stripeAddonPhoneVoicePriceTest: "price_pv_m",
    stripeAddonPhoneVoicePriceYearlyTest: "price_pv_y",
  }));
  vi.stubGlobal("getRoleContextWith", async () => ({ context: { hats: { admin }, active: admin }, allowed: true, rows: {} }));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.op === "readItem") return { ...org };
      if (op.op === "readItems") return suspendedAt ? [{ suspended_at: suspendedAt }] : [];
      writes.push(op);
      if (op.op === "updateItem") org = { ...org, ...op.data };
      return {};
    },
  }));
});

const refused = (status: number) => expect(route(event)).rejects.toMatchObject({ statusCode: status });

describe.each([
  ["phone_line", "price_pl_m", "price_pl_y"],
  ["phone_voice", "price_pv_m", "price_pv_y"],
] as const)("%s", (addon, monthly, yearly) => {
  beforeEach(() => {
    body = { orgId: "org-1", addon, enabled: true };
    if (addon === "phone_voice") org.active_addons = { phone_line: true };
  });

  it("turns on at the band's interval, and tells the lifecycle", async () => {
    const was = org.active_addons;
    const r = await route(event);
    expect(stripe.subscriptionItems.create).toHaveBeenCalledWith(expect.objectContaining({ subscription: "sub_1", price: monthly }));
    expect(r).toMatchObject({ addon, enabled: true, held: null });
    expect(r.addons[addon]).toBe(true);
    expect(applyPhoneAddonChange).toHaveBeenCalledWith("org-1", was, expect.objectContaining({ [addon]: true }));
  });

  it("uses the yearly price on a yearly band", async () => {
    stripe.subscriptions.retrieve.mockResolvedValue(subscription([["band_year", "year"]]));
    await route(event);
    expect(stripe.subscriptionItems.create).toHaveBeenCalledWith(expect.objectContaining({ price: yearly }));
  });

  it("is refused in the demo (403) with no Stripe call", async () => {
    org.is_demo = true;
    await refused(403);
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
  });

  it("a free community is switched on the org alone: no Stripe", async () => {
    org.is_free_account = true;
    const r = await route(event);
    expect(r.addons[addon]).toBe(true);
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(stripe.subscriptionItems.create).not.toHaveBeenCalled();
    expect(writes).toHaveLength(1);
  });

  it("answers 503 when no price is set, before Stripe is read", async () => {
    vi.stubGlobal("useRuntimeConfig", () => ({}));
    await refused(503);
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
  });

  it("can't be turned on before phone service is set up: 503, nothing charged or written", async () => {
    service.phone = false;
    for (const free of [false, true]) {
      org.is_free_account = free;
      await expect(route(event)).rejects.toMatchObject({ statusCode: 503, data: { reason: "not_configured" } });
    }
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(stripe.subscriptionItems.create).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(applyPhoneAddonChange).not.toHaveBeenCalled();
  });

  it("can still be turned off when phone service is not set up", async () => {
    service.phone = service.voice = false;
    org.active_addons = { phone_line: true, phone_voice: true };
    body = { ...body, enabled: false };
    const r = await route(event);
    expect(r.addons[addon]).toBe(false);
  });

  it("turns off with no subscription, without asking Stripe", async () => {
    org.stripe_subscription_id = null;
    org.active_addons = { phone_line: true };
    body = { ...body, enabled: false };
    await expect(route(event)).resolves.toBeTruthy();
  });

  it("answers 409 with no subscription", async () => {
    org.stripe_subscription_id = null;
    await refused(409);
    expect(stripe.subscriptionItems.create).not.toHaveBeenCalled();
  });

  it("a plain member, a signed-out caller and an inactive admin get 404, Stripe untouched", async () => {
    admin = false;
    await refused(404);
    vi.stubGlobal("getRoleContextWith", async () => ({ context: { hats: { admin: true }, active: false }, allowed: true, rows: {} }));
    await refused(404);
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(applyPhoneAddonChange).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });
});

describe("the two keys together", () => {
  it("an unknown add-on is 400 unknown_addon", async () => {
    body.addon = "extra_storage_100";
    await expect(route(event)).rejects.toMatchObject({ statusCode: 400, data: { reason: "unknown_addon" } });
  });

  it("the role is checked before the add-on is read", async () => {
    admin = false;
    body.addon = "nonsense";
    await refused(404);
  });

  it("the voice without the line: 409 phone_line_required and no Stripe call", async () => {
    body.addon = "phone_voice";
    await expect(route(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "phone_line_required" } });
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(stripe.subscriptionItems.create).not.toHaveBeenCalled();
    expect(applyPhoneAddonChange).not.toHaveBeenCalled();
  });

  it("the voice needs its own service: 503 for the voice, while the line still turns on", async () => {
    service.voice = false;
    await expect(route(event)).resolves.toMatchObject({ addons: { phone_line: true } });
    stripe.subscriptionItems.create.mockClear();
    body.addon = "phone_voice";
    await expect(route(event)).rejects.toMatchObject({ statusCode: 503, data: { reason: "not_configured" } });
    expect(stripe.subscriptionItems.create).not.toHaveBeenCalled();
  });

  it("the line off with the voice on removes the voice item first, then the line item", async () => {
    org.active_addons = { phone_line: true, phone_voice: true, extra_storage_100: true };
    body = { orgId: "org-1", addon: "phone_line", enabled: false };
    stripe.subscriptions.retrieve.mockResolvedValue(subscription([["band_month", "month"], ["price_pl_m", "month"], ["price_pv_m", "month"]]));
    const r = await route(event);
    expect(stripe.subscriptionItems.del.mock.calls.map((c) => c[0])).toEqual(["si_2", "si_1"]);
    expect(r.addons).toEqual({ phone_line: false, phone_voice: false });
    expect(applyPhoneAddonChange).toHaveBeenCalledWith(
      "org-1",
      { phone_line: true, phone_voice: true, extra_storage_100: true },
      { extra_storage_100: true }
    );
  });

  it("the line item failing leaves the line on and the voice off", async () => {
    org.active_addons = { phone_line: true, phone_voice: true };
    body = { orgId: "org-1", addon: "phone_line", enabled: false };
    stripe.subscriptions.retrieve.mockResolvedValue(subscription([["band_month", "month"], ["price_pl_m", "month"], ["price_pv_m", "month"]]));
    stripe.subscriptionItems.del.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("stripe down"));
    await expect(route(event)).rejects.toThrow("stripe down");
    expect(stripe.subscriptionItems.del.mock.calls.map((c) => c[0])).toEqual(["si_2", "si_1"]);
    // The voice write landed; the line was never written off.
    expect(writes).toHaveLength(1);
    expect(writes[0].data.active_addons).toEqual({ phone_line: true });
    expect(applyPhoneAddonChange).not.toHaveBeenCalled();
  });

  it("the line off with no voice removes just the line item and says when the number is released", async () => {
    org.active_addons = { phone_line: true };
    suspendedAt = "2026-12-01T00:00:00.000Z";
    body = { orgId: "org-1", addon: "phone_line", enabled: false };
    stripe.subscriptions.retrieve.mockResolvedValue(subscription([["band_month", "month"], ["price_pl_m", "month"]]));
    const r = await route(event);
    expect(stripe.subscriptionItems.del).toHaveBeenCalledTimes(1);
    expect(r.held).toBe("2026-12-31T00:00:00.000Z");
  });

  it("the voice off removes only the voice item", async () => {
    org.active_addons = { phone_line: true, phone_voice: true };
    body = { orgId: "org-1", addon: "phone_voice", enabled: false };
    stripe.subscriptions.retrieve.mockResolvedValue(subscription([["band_month", "month"], ["price_pl_m", "month"], ["price_pv_m", "month"]]));
    const r = await route(event);
    expect(stripe.subscriptionItems.del.mock.calls.map((c) => c[0])).toEqual(["si_2"]);
    expect(r.addons).toEqual({ phone_line: true, phone_voice: false });
  });

  it("finds the community by slug", async () => {
    body = { slug: "oak", addon: "phone_line", enabled: true };
    await expect(route(event)).resolves.toMatchObject({ addon: "phone_line" });
  });
});
