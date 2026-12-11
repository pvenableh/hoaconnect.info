/**
 * Test mode per community (docs/spec-payments-exact.md §7, package 1.10).
 *
 * The pure rules (core/shared/billing/stripe-mode.ts) and the operator route
 * POST /api/ops/communities/:id/payments-mode with its wall. The console's
 * guard and audit wrapper (ops-actions) are covered by ops-console.test.ts;
 * here they pass the body through so the route's own refusals are what is
 * tested. Key choice per community is in paymentintent.test.ts and
 * stripe-webhook.test.ts ("test mode per community").
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import {
  countsAsPlatformRevenue,
  eventModeRefusal,
  modeOfOrg,
  modeSwitchRefusal,
  secretKeyEnvFor,
} from "#core/shared/billing/stripe-mode";

const h = vi.hoisted(() => ({
  body: {} as Record<string, unknown>,
  org: null as Record<string, unknown> | null,
  /** payment_transactions rows: { livemode } */
  txns: [] as { id: string; livemode: boolean | null }[],
  updates: [] as { collection: string; id: string; data: any }[],
}));

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query?: unknown) => ({ cmd: "readItem", collection, id, query }),
  readItems: (collection: string, query?: unknown) => ({ cmd: "readItems", collection, query }),
  updateItem: (collection: string, id: string, data: unknown) => ({ cmd: "updateItem", collection, id, data }),
}));
vi.mock("#core/server/utils/ops-actions", () => ({
  beginOpsAction: async () => ({ actor: { userId: "u-ops" }, body: { reason: "Set up the test community", requestId: "req-12345678", ...h.body } }),
  runOpsAction: async (o: { perform: (k: string) => Promise<any> }) => o.perform("key"),
}));

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("getRouterParam", () => "org-1");
vi.stubGlobal("getTypedDirectus", () => ({
  request: async (op: any) => {
    if (op.cmd === "readItem" && op.collection === "hoa_organizations") {
      if (!h.org) throw new Error("not found");
      return h.org;
    }
    if (op.cmd === "readItems" && op.collection === "payment_transactions") {
      const f = op.query.filter;
      const match = (t: { livemode: boolean | null }, c: any): boolean =>
        c._or ? c._or.some((x: any) => match(t, x)) : c.livemode._null ? t.livemode == null : t.livemode === c.livemode._eq;
      return h.txns.filter((t) => match(t, f)).slice(0, op.query.limit);
    }
    if (op.cmd === "updateItem") {
      h.updates.push(op);
      return { id: op.id };
    }
    return null;
  },
}));

const route = (await import("#core/server/api/ops/communities/[id]/payments-mode.post")).default as (e: H3Event) => Promise<any>;
const event = {} as H3Event;
const saved = { mode: process.env.STRIPE_MODE, fields: process.env.PAYMENT_FEE_FIELDS };

beforeEach(() => {
  process.env.STRIPE_MODE = "live";
  process.env.PAYMENT_FEE_FIELDS = "1";
  h.body = { testMode: true };
  h.org = { id: "org-1", name: "Test Pines", slug: "test-pines", is_demo: false, payments_test_mode: false, stripe_connect_account_id: null };
  h.txns = [];
  h.updates = [];
});
afterEach(() => {
  for (const [k, v] of [["STRIPE_MODE", saved.mode], ["PAYMENT_FEE_FIELDS", saved.fields]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("the community's mode", () => {
  it("its flag puts it in test mode whatever the platform runs", () => {
    expect(modeOfOrg({ payments_test_mode: true }, true)).toBe("test");
    expect(modeOfOrg({ payments_test_mode: false }, true)).toBe("live");
    expect(modeOfOrg(null, true)).toBe("live");
    expect(modeOfOrg({ payments_test_mode: false }, false)).toBe("test");
  });

  it("the worker's key: a test community never the live key, a live one never the test key", () => {
    expect(secretKeyEnvFor(modeOfOrg({ payments_test_mode: true }, true))).toBe("STRIPE_SECRET_KEY_TEST");
    expect(secretKeyEnvFor(modeOfOrg({ payments_test_mode: false }, true))).toBe("STRIPE_SECRET_KEY_LIVE");
  });

  it("an event of the other mode is refused", () => {
    expect(eventModeRefusal(true, "test")).toMatch(/live-mode event for a test-mode community/);
    expect(eventModeRefusal(false, "live")).toMatch(/test-mode event for a live-mode community/);
    expect(eventModeRefusal(true, "live")).toBeNull();
    expect(eventModeRefusal(false, "test")).toBeNull();
  });

  it("test rows are never platform revenue", () => {
    expect(countsAsPlatformRevenue({ livemode: false }, true)).toBe(false);
    expect(countsAsPlatformRevenue({ livemode: true }, true)).toBe(true);
    expect(countsAsPlatformRevenue({ livemode: null }, true)).toBe(true);
    expect(countsAsPlatformRevenue({ livemode: null }, false)).toBe(false);
  });

  it("the wall, as a rule", () => {
    const base = { liveTransactions: 0, testTransactions: 0, hasConnectAccount: false };
    expect(modeSwitchRefusal({ ...base, from: "live", to: "test", liveTransactions: 1 })).toBe("has_live_payments");
    expect(modeSwitchRefusal({ ...base, from: "test", to: "live", testTransactions: 3 })).toBe("has_test_payments");
    expect(modeSwitchRefusal({ ...base, from: "live", to: "test", hasConnectAccount: true })).toBe("connect_account_in_other_mode");
    // On a test platform the flag changes nothing it runs in: the account stays valid.
    expect(modeSwitchRefusal({ ...base, from: "test", to: "test", hasConnectAccount: true })).toBeNull();
    expect(modeSwitchRefusal({ ...base, from: "live", to: "test" })).toBeNull();
  });
});

describe("POST /api/ops/communities/:id/payments-mode", () => {
  it("puts a clean community in test mode", async () => {
    const out = await route(event);
    expect(out).toMatchObject({ result: { testMode: true, mode: "test" }, audit: { before: { payments_test_mode: false }, after: { payments_test_mode: true } } });
    expect(h.updates).toEqual([expect.objectContaining({ collection: "hoa_organizations", id: "org-1", data: { payments_test_mode: true } })]);
  });

  it("the wall: refuses test mode while the community has any live payment", async () => {
    h.txns = [{ id: "t1", livemode: true }];
    await expect(route(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "has_live_payments" } });
    expect(h.updates).toEqual([]);
  });

  it("the wall: refuses taking a community live while it has test payments", async () => {
    h.org = { ...h.org!, payments_test_mode: true };
    h.body = { testMode: false };
    h.txns = [{ id: "t1", livemode: false }];
    await expect(route(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "has_test_payments" } });
    expect(h.updates).toEqual([]);
  });

  it("the wall: refuses while a connected account of the other mode is held (D-E)", async () => {
    h.org = { ...h.org!, stripe_connect_account_id: "acct_live" };
    await expect(route(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "connect_account_in_other_mode" } });
    expect(h.updates).toEqual([]);
  });

  it("a row with no livemode (a cheque, a mirror) in a live community is real money: it blocks test mode", async () => {
    h.txns = [{ id: "cheque", livemode: null }];
    await expect(route(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "has_live_payments" } });
    expect(h.updates).toEqual([]);
  });

  it("a row with no livemode in a test community doesn't block taking it live", async () => {
    h.org = { ...h.org!, payments_test_mode: true };
    h.body = { testMode: false };
    h.txns = [{ id: "cheque", livemode: null }];
    await expect(route(event)).resolves.toMatchObject({ result: { testMode: false } });
  });

  it("keeps the public demo out of test mode", async () => {
    h.org = { ...h.org!, is_demo: true };
    await expect(route(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "demo" } });
    expect(h.updates).toEqual([]);
  });

  it("answers unchanged when it is already so", async () => {
    h.org = { ...h.org!, payments_test_mode: true };
    await expect(route(event)).resolves.toMatchObject({ unchanged: true });
    expect(h.updates).toEqual([]);
  });

  it("404 for an unknown community", async () => {
    h.org = null;
    await expect(route(event)).rejects.toMatchObject({ statusCode: 404 });
  });
});
