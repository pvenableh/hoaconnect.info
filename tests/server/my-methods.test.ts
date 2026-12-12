// GET and DELETE /api/org/money/my-methods (docs/spec-payments-owner.md §3.5):
// the caller's own saved methods only; the autopay one cannot be removed; a
// removal detaches the method on the connected account.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { resetAccountingLeadCache } from "#core/server/utils/quickbooks";

const { detach } = vi.hoisted(() => ({ detach: vi.fn() }));

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query?: any) => ({ cmd: "readItems", collection, query }),
  updateItem: (collection: string, id: string, data: any) => ({ cmd: "updateItem", collection, id, data }),
}));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const list = (await import("#core/server/api/org/money/my-methods/index.get")).default as (e: H3Event) => Promise<any>;
const remove = (await import("#core/server/api/org/money/my-methods/[id].delete")).default as (e: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const OWNER = "55555555-5555-4555-8555-555555555555";
const event = {} as H3Event;

type Row = Record<string, any>;
let rows: Row[];
let updates: Row[];
let lead: boolean;
let routeId: string;

const matches = (r: Row, f: any) =>
  (!f.id || r.id === f.id._eq) &&
  (!f.member || r.member === f.member._eq) &&
  (!f.organization || r.organization === f.organization._eq) &&
  (!f.status || r.status === f.status._eq);

beforeEach(() => {
  vi.clearAllMocks();
  resetAccountingLeadCache();
  lead = false;
  routeId = "m-card";
  updates = [];
  rows = [
    { id: "m-card", organization: ORG, member: ME, type: "card", brand: "visa", last4: "4242", is_autopay: false, status: "active", stripe_payment_method_id: "pm_card", date_updated: "2026-12-01T00:00:00Z" },
    { id: "m-bank", organization: ORG, member: ME, type: "us_bank_account", brand: "STRIPE TEST BANK", last4: "6789", is_autopay: true, status: "active", stripe_payment_method_id: "pm_bank", date_updated: "2026-12-05T00:00:00Z" },
    { id: "m-old", organization: ORG, member: ME, type: "card", is_autopay: false, status: "disabled", stripe_payment_method_id: "pm_old" },
    { id: "m-owner", organization: ORG, member: OWNER, type: "card", is_autopay: false, status: "active", stripe_payment_method_id: "pm_owner" },
  ];
  vi.stubGlobal("getQuery", () => ({ orgId: ORG }));
  vi.stubGlobal("getRouterParam", () => routeId);
  vi.stubGlobal("requireMembership", async () => ({ memberId: ME }));
  vi.stubGlobal("requireModule", vi.fn(async () => undefined));
  vi.stubGlobal("isDemoOrg", async () => false);
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => ({
    ...(specs.__quickbooks_lead ? { __quickbooks_lead: lead ? [{ id: "l" }] : [] } : {}),
    ...(specs.methods ? { methods: rows.filter((r) => matches(r, specs.methods.filter)) } : {}),
  }));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.cmd === "updateItem") return updates.push({ id: op.id, ...op.data }), { id: op.id };
      return rows.filter((r) => matches(r, op.query.filter)).map((r) => ({ ...r, organization: { stripe_connect_account_id: "acct_org" } }));
    },
  }));
  vi.stubGlobal("getStripeFor", async () => ({ stripe: { paymentMethods: { detach } }, mode: "test" }));
});

describe("GET my-methods", () => {
  it("lists the caller's own active methods, last used first; never another member's", async () => {
    const res = await list(event);
    expect(res.methods).toEqual([
      { id: "m-bank", type: "us_bank_account", last4: "6789", brand: "STRIPE TEST BANK", isAutopay: true, lastUsedAt: "2026-12-05T00:00:00Z" },
      { id: "m-card", type: "card", last4: "4242", brand: "visa", isAutopay: false, lastUsedAt: "2026-12-01T00:00:00Z" },
    ]);
  });
  it("offers nothing while QuickBooks leads", async () => {
    lead = true;
    expect((await list(event)).methods).toEqual([]);
  });
});

describe("DELETE my-methods/[id]", () => {
  it("detaches on the connected account and disables the row", async () => {
    expect(await remove(event)).toEqual({ id: "m-card", removed: true });
    expect(detach).toHaveBeenCalledWith("pm_card", undefined, { stripeAccount: "acct_org" });
    expect(updates).toEqual([{ id: "m-card", status: "disabled" }]);
  });
  it("the autopay method cannot be removed", async () => {
    routeId = "m-bank";
    await expect(remove(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "autopay_method" } });
    expect(detach).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });
  it("another member's method, or one already removed, is 404", async () => {
    routeId = "m-owner";
    await expect(remove(event)).rejects.toMatchObject({ statusCode: 404 });
    routeId = "m-old";
    await expect(remove(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(detach).not.toHaveBeenCalled();
  });
  it("a method already gone on Stripe is still removed here", async () => {
    detach.mockRejectedValueOnce(Object.assign(new Error("gone"), { code: "resource_missing" }));
    await remove(event);
    expect(updates).toEqual([{ id: "m-card", status: "disabled" }]);
  });
  it("the demo is refused", async () => {
    vi.stubGlobal("isDemoOrg", async () => true);
    await expect(remove(event)).rejects.toMatchObject({ statusCode: 403 });
  });
});
