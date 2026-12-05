/**
 * toggleAddon (core/server/utils/addon-toggle.ts): a free (comped) community
 * switches add-ons on the org directly, never touching Stripe; a paying one
 * still goes through its subscription; neither free nor subscribed is 409.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query: any) => ({ op: "readItem", collection, id, query }),
  updateItem: (collection: string, id: string, data: any) => ({ op: "updateItem", collection, id, data }),
}));

const stripeCalls: string[] = [];
vi.mock("#core/server/utils/stripe", () => ({
  getStripe: () => ({
    subscriptions: {
      retrieve: async (id: string) => {
        stripeCalls.push(`retrieve:${id}`);
        return { items: { data: [{ price: { id: "price_band", recurring: { interval: "month" } } }] } };
      },
    },
    subscriptionItems: {
      create: async (item: any) => {
        stripeCalls.push(`create:${item.price}`);
        return { id: "si_1" };
      },
      del: async (id: string) => {
        stripeCalls.push(`del:${id}`);
        return {};
      },
    },
  }),
}));

let prices: Record<string, { month: string | null; year: string | null }> = {};
vi.mock("#core/server/utils/addon-prices", () => ({ addonPriceIds: () => prices }));

let org: Record<string, unknown> = {};
const writes: any[] = [];
vi.stubGlobal("getTypedDirectus", () => ({
  request: async (op: any) => {
    if (op.op === "readItem") return { ...org };
    if (op.op === "updateItem") {
      writes.push(op);
      return {};
    }
    throw new Error(`unexpected ${op.op}`);
  },
}));
vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.statusMessage), e));

const { toggleAddon } = await import("#core/server/utils/addon-toggle");

beforeEach(() => {
  stripeCalls.length = 0;
  writes.length = 0;
  prices = {
    extra_storage_100: { month: "price_s_m", year: "price_s_y" },
    connection_access: { month: "price_a_m", year: "price_a_y" },
    connection_cameras: { month: "price_c_m", year: "price_c_y" },
  };
});

describe("toggleAddon", () => {
  it("a free community turns an add-on on without Stripe", async () => {
    org = { id: "o1", is_demo: false, is_free_account: true, stripe_subscription_id: null, active_addons: { connection_access: true } };
    const r = await toggleAddon("o1", "connection_cameras", true);
    expect(r.after).toEqual({ connection_access: true, connection_cameras: true });
    expect(stripeCalls).toEqual([]);
    expect(writes).toEqual([
      { op: "updateItem", collection: "hoa_organizations", id: "o1", data: { active_addons: { connection_access: true, connection_cameras: true } } },
    ]);
  });

  it("a free community turns an add-on off without Stripe", async () => {
    org = { id: "o1", is_demo: false, is_free_account: true, stripe_subscription_id: "sub_1", active_addons: { connection_access: true } };
    const r = await toggleAddon("o1", "connection_access", false);
    expect(r).toMatchObject({ before: { connection_access: true }, after: {} });
    expect(stripeCalls).toEqual([]);
  });

  it("a free community needs no configured price", async () => {
    prices.connection_cameras = { month: null, year: null };
    org = { id: "o1", is_demo: false, is_free_account: true, active_addons: null };
    await expect(toggleAddon("o1", "connection_cameras", true)).resolves.toMatchObject({ after: { connection_cameras: true } });
  });

  it("the demo is still refused, free or not", async () => {
    org = { id: "o1", is_demo: true, is_free_account: true };
    await expect(toggleAddon("o1", "connection_access", true)).rejects.toMatchObject({ statusCode: 403 });
    expect(writes).toEqual([]);
  });

  it("neither free nor subscribed is 409, nothing written", async () => {
    org = { id: "o1", is_demo: false, is_free_account: false, stripe_subscription_id: null, active_addons: null };
    await expect(toggleAddon("o1", "connection_access", true)).rejects.toMatchObject({ statusCode: 409 });
    expect(writes).toEqual([]);
  });

  it("a paying community still adds the price to its subscription", async () => {
    org = { id: "o1", is_demo: false, is_free_account: false, stripe_subscription_id: "sub_1", active_addons: {} };
    await toggleAddon("o1", "connection_access", true);
    expect(stripeCalls).toEqual(["retrieve:sub_1", "create:price_a_m"]);
    expect(writes[0].data).toEqual({ active_addons: { connection_access: true } });
  });
});
