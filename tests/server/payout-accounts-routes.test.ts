/**
 * Payout accounts (docs/spec-fund-routing.md §5, package 6.2a): the routes
 * under /api/org/money/payout-accounts and the operator switch
 * POST /api/ops/communities/:id/fund-routing.
 *
 * - Adding sends Stripe only the Stripe.js token: no account or routing
 *   number in our request to Stripe, in the stored row, or in the logs; a body
 *   carrying a number is refused before Stripe is asked anything.
 * - Mapping writes `finance_funds.payout_account` and an audit line.
 * - Removing is refused for the default, while a fund maps to the account,
 *   and while routed payouts owe it (`planRoutes`).
 * - The switch refuses an unmapped active fund and sets a manual schedule.
 * - Who: admin changes; Treasurer reads; owners never.
 *
 * Stripe is mocked; Directus is the stateful in-memory double.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import { MemoryDirectus } from "./support/memory-directus";
import { memoryBatch } from "./support/memory-batch";

const s = vi.hoisted(() => ({
  createExternalAccount: vi.fn(),
  deleteExternalAccount: vi.fn(),
  updateExternalAccount: vi.fn(),
  listExternalAccounts: vi.fn(),
  accountsUpdate: vi.fn(),
}));

vi.mock("stripe", () => {
  function MockStripe(this: any) {
    this.accounts = {
      createExternalAccount: s.createExternalAccount,
      deleteExternalAccount: s.deleteExternalAccount,
      updateExternalAccount: s.updateExternalAccount,
      listExternalAccounts: s.listExternalAccounts,
      update: s.accountsUpdate,
    };
  }
  return { default: MockStripe };
});
vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);
vi.mock("#core/server/utils/ops-actions", () => ({
  beginOpsAction: async (event: any) => ({ actor: { userId: "u-ops" }, body: { reason: "Turn routing on", requestId: "req-12345678", ...event.body } }),
  runOpsAction: async (o: { perform: (k: string) => Promise<any> }) => {
    const done = await o.perform("ops:key");
    return { ok: true, result: done.result, unchanged: !!done.unchanged, audit: done.audit ?? null };
  },
}));

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const utils = await import("#core/server/utils/payout-accounts");
for (const [k, v] of Object.entries(utils)) vi.stubGlobal(k, v);

const ORG = "11111111-1111-4111-8111-111111111111";
const ACCT = "acct_1Route";
const OP = "22222222-2222-4222-8222-222222222201";
const RES = "22222222-2222-4222-8222-222222222202";
const ROOF = "22222222-2222-4222-8222-222222222203";
const PA_DEF = "33333333-3333-4333-8333-333333333301";
const PA_SAV = "33333333-3333-4333-8333-333333333302";
const ROUTING = "110000000";
const ACCOUNT_NO = "000123456789";

let db: MemoryDirectus;
let who: "admin" | "treasurer" | "owner";
let audits: any[];
let logs: string[];
let demo: boolean;

interface Ev {
  body?: unknown;
  query?: Record<string, string>;
  params?: Record<string, string>;
}
const ev = (e: Ev) => e as unknown as H3Event;

const routes = {
  get: (await import("#core/server/api/org/money/payout-accounts/index.get")).default as (e: H3Event) => Promise<any>,
  add: (await import("#core/server/api/org/money/payout-accounts/index.post")).default as (e: H3Event) => Promise<any>,
  remove: (await import("#core/server/api/org/money/payout-accounts/[id].delete")).default as (e: H3Event) => Promise<any>,
  patch: (await import("#core/server/api/org/money/payout-accounts/[id].patch")).default as (e: H3Event) => Promise<any>,
  map: (await import("#core/server/api/org/money/payout-accounts/map.patch")).default as (e: H3Event) => Promise<any>,
  switch: (await import("#core/server/api/ops/communities/[id]/fund-routing.post")).default as (e: H3Event) => Promise<any>,
};

const ba = (over: Record<string, unknown> = {}) => ({
  id: "ba_new",
  object: "bank_account",
  currency: "usd",
  last4: "6789",
  bank_name: "STRIPE TEST BANK",
  status: "new",
  default_for_currency: false,
  ...over,
});

const env = { mode: process.env.STRIPE_MODE, live: process.env.FUND_ROUTING_LIVE };

beforeEach(() => {
  vi.clearAllMocks();
  who = "admin";
  demo = false;
  audits = [];
  logs = [];
  for (const level of ["log", "warn", "error", "info"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")));
  }
  process.env.STRIPE_MODE = "test";
  delete process.env.FUND_ROUTING_LIVE;

  db = new MemoryDirectus({ payout_accounts: ["stripe_external_account_id"] });
  db.seed("hoa_organizations", [
    { id: ORG, name: "Lenox", timezone: "America/New_York", stripe_connect_account_id: ACCT, payments_test_mode: true, fund_routing: "sweep", fund_routing_from: null },
  ]);
  db.seed("finance_funds", [
    { id: OP, organization: ORG, name: "Operating", kind: "operating", status: "active", payout_account: null, sort: 0 },
    { id: RES, organization: ORG, name: "Reserve savings", kind: "reserve", status: "active", payout_account: null, sort: 1 },
  ]);
  db.seed("payout_accounts", [
    { id: PA_DEF, organization: ORG, stripe_external_account_id: "ba_default", last4: "4321", bank_name: "Truist", is_default: true, status: "active", livemode: false },
    { id: PA_SAV, organization: ORG, stripe_external_account_id: "ba_savings", last4: "6789", bank_name: "Truist", is_default: false, status: "active", livemode: false },
  ]);

  vi.stubGlobal("getTypedDirectus", () => db);
  vi.stubGlobal("readItemsBatch", memoryBatch(db, { m2o: { "payment_allocations.transaction": "payment_transactions" } }));
  vi.stubGlobal("useRuntimeConfig", () => ({ stripeSecretKeyTest: "sk_test_x", stripeSecretKeyLive: "sk_live_x", public: {} }));
  vi.stubGlobal("getQuery", (e: any) => e.query ?? {});
  vi.stubGlobal("getRouterParam", (e: any, k: string) => e.params?.[k]);
  vi.stubGlobal("readBody", async (e: any) => e.body);
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: `user-${who}` } }));
  vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin: who === "admin" }));
  vi.stubGlobal("getBoardSeatActor", async () => (who === "treasurer" ? ("board_treasurer" as const) : null));
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireNoAccountingLead", async () => undefined);
  vi.stubGlobal("isDemoOrg", async () => demo);
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("getStripeFor", async () => {
    const { default: Stripe } = await import("stripe");
    const org = db.one("hoa_organizations", ORG)!;
    return { stripe: new (Stripe as any)(), mode: org.payments_test_mode ? "test" : "live" };
  });
  vi.stubGlobal("writeAuditEntry", async (e: any) => void audits.push(e));
  vi.stubGlobal("ledgerActorFor", async () => ({ userId: `user-${who}`, name: "Pat Lee", email: "pat@example.test" }));

  s.createExternalAccount.mockImplementation(async () => ba());
  s.deleteExternalAccount.mockResolvedValue({ id: "ba_savings", deleted: true });
  s.updateExternalAccount.mockImplementation(async (_a: string, id: string) => ba({ id, default_for_currency: true, last4: "6789" }));
  s.listExternalAccounts.mockResolvedValue({ data: [] });
  s.accountsUpdate.mockResolvedValue({ id: ACCT });
});
afterEach(() => {
  for (const [k, v] of [["STRIPE_MODE", env.mode], ["FUND_ROUTING_LIVE", env.live]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const add = (body: Record<string, unknown>) => routes.add(ev({ body: { orgId: ORG, ...body } }));
const status = async (p: Promise<unknown>) => p.then(() => 200, (e: any) => e.statusCode ?? 500);

/** Turn routing on from Dec 1 with one available payment: Operating $426.66, Reserve $106.67. */
function routedWithMoney(sent: Array<{ account: string; lines: Array<{ fund: string; cents: number }>; status?: string }> = []) {
  const org = db.one("hoa_organizations", ORG)!;
  Object.assign(org, { fund_routing: "routed", fund_routing_from: "2026-12-01T00:00:00.000Z" });
  db.one("finance_funds", RES)!.payout_account = PA_SAV;
  db.seed("payment_transactions", [
    { id: "tx-1", organization: ORG, method: "online", status: "succeeded", amount: 536.33, convenience_fee: 3, stripe_fee: 4.29, platform_fee: 0.98, available_on: "2026-12-05", date_created: "2026-12-02T10:00:00Z" },
  ]);
  db.seed("payment_allocations", [
    { id: "al-1", organization: ORG, transaction: "tx-1", fund: OP, kind: "payment", amount: 426.66, date: "2026-12-02" },
    { id: "al-2", organization: ORG, transaction: "tx-1", fund: RES, kind: "payment", amount: 106.67, date: "2026-12-02" },
  ]);
  db.seed(
    "stripe_payouts",
    sent.map((p, i) => ({ id: `po-${i}`, organization: ORG, payout_account: p.account, route_key: `route:${ORG}:2026-12-08:${p.account}`, route_lines: p.lines, status: p.status ?? "paid", amount: p.lines.reduce((x, l) => x + l.cents, 0) / 100, date_created: "2026-12-08T14:00:00Z" }))
  );
}

describe("adding a bank account", () => {
  it("sends Stripe only the token; no account or routing number in the request, the row, or the logs", async () => {
    const r = await add({ token: "btok_1TestToken" });
    expect(r.account).toMatchObject({ last4: "6789", status: "active" });

    expect(s.createExternalAccount).toHaveBeenCalledTimes(1);
    const [acct, params, opts] = s.createExternalAccount.mock.calls[0]!;
    expect(acct).toBe(ACCT);
    expect(params).toMatchObject({ external_account: "btok_1TestToken" });
    // Stripe refuses `default_for_currency: false` ("cannot be set to false"): it is never sent.
    expect(params).not.toHaveProperty("default_for_currency");
    expect(opts).toMatchObject({ idempotencyKey: expect.stringContaining("btok_1TestToken") });
    const sentToStripe = JSON.stringify(s.createExternalAccount.mock.calls);
    expect(sentToStripe).not.toContain(ACCOUNT_NO);
    expect(sentToStripe).not.toContain(ROUTING);
    expect(sentToStripe).not.toMatch(/routing_number|account_number/);

    const row = db.all("payout_accounts", { stripe_external_account_id: { _eq: "ba_new" } })[0]!;
    expect(row).toMatchObject({ organization: ORG, last4: "6789", bank_name: "STRIPE TEST BANK", is_default: false, status: "active", livemode: false, created_by: "user-admin" });
    expect(Object.keys(row).sort()).toEqual(
      ["bank_account", "bank_name", "created_by", "failure_message", "id", "is_default", "last4", "livemode", "organization", "status", "stripe_external_account_id"].sort()
    );
    expect(JSON.stringify(db.rows.get("payout_accounts"))).not.toContain(ACCOUNT_NO);
    expect(logs.join("\n")).not.toContain(ACCOUNT_NO);
    expect(logs.join("\n")).not.toContain("btok_1TestToken");

    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ event_type: "payout_accounts_changed", visibility: "board", organization: ORG });
    expect(audits[0].summary).toContain("••6789");
  });

  it("refuses a body that carries the numbers, before Stripe is asked, and never echoes them", async () => {
    const err = await add({ token: "btok_1TestToken", account_number: ACCOUNT_NO, routing_number: ROUTING }).catch((e) => e);
    expect(err.statusCode).toBe(400);
    expect(String(err.message)).not.toContain(ACCOUNT_NO);
    expect(s.createExternalAccount).not.toHaveBeenCalled();
    expect(logs.join("\n")).not.toContain(ACCOUNT_NO);
    // A raw number in the token's place is no token.
    expect(await status(add({ token: ACCOUNT_NO }))).toBe(400);
    expect(s.createExternalAccount).not.toHaveBeenCalled();
  });

  it("refuses live mode unless FUND_ROUTING_LIVE=1, and a non-USD or card account", async () => {
    db.one("hoa_organizations", ORG)!.payments_test_mode = false;
    expect(await status(add({ token: "btok_live1234" }))).toBe(409);
    expect(s.createExternalAccount).not.toHaveBeenCalled();

    db.one("hoa_organizations", ORG)!.payments_test_mode = true;
    s.createExternalAccount.mockResolvedValueOnce({ id: "card_1", object: "card", currency: "usd" });
    expect(await status(add({ token: "btok_card1234" }))).toBe(400);
  });

  it("links the bank feed's row only when it is the community's", async () => {
    db.seed("bank_accounts", [{ id: "44444444-4444-4444-8444-444444444401", organization: "other-org", mask: "6789" }]);
    expect(await status(add({ token: "btok_1TestToken", bankAccountId: "44444444-4444-4444-8444-444444444401" }))).toBe(400);
    expect(s.createExternalAccount).not.toHaveBeenCalled();
  });
});

describe("mapping a fund", () => {
  it("writes finance_funds.payout_account and an audit line", async () => {
    const r = await routes.map(ev({ body: { orgId: ORG, fundId: RES, payoutAccountId: PA_SAV } }));
    expect(r).toMatchObject({ fundId: RES, payoutAccountId: PA_SAV, unchanged: false });
    expect(db.one("finance_funds", RES)!.payout_account).toBe(PA_SAV);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ event_type: "payout_accounts_changed", payload: { action: "mapped", fund: RES, payout_account: PA_SAV, before: null } });
    expect(audits[0].summary).toBe("Reserve savings's money now goes to Bank account ••6789 (Truist), by Pat Lee.");

    // Back to the default (§4.8 "Send With Operating"); the same again writes nothing.
    await routes.map(ev({ body: { orgId: ORG, fundId: RES, payoutAccountId: null } }));
    expect(db.one("finance_funds", RES)!.payout_account).toBeNull();
    const again = await routes.map(ev({ body: { orgId: ORG, fundId: RES, payoutAccountId: null } }));
    expect(again.unchanged).toBe(true);
    expect(audits).toHaveLength(2);
  });

  it("refuses a failing, removed or foreign account, and a closed fund", async () => {
    db.one("payout_accounts", PA_SAV)!.status = "failing";
    expect(await status(routes.map(ev({ body: { orgId: ORG, fundId: RES, payoutAccountId: PA_SAV } })))).toBe(409);
    db.one("payout_accounts", PA_SAV)!.status = "removed";
    expect(await status(routes.map(ev({ body: { orgId: ORG, fundId: RES, payoutAccountId: PA_SAV } })))).toBe(400);
    db.seed("payout_accounts", [{ id: "33333333-3333-4333-8333-333333333399", organization: "other-org", stripe_external_account_id: "ba_x", status: "active" }]);
    expect(await status(routes.map(ev({ body: { orgId: ORG, fundId: RES, payoutAccountId: "33333333-3333-4333-8333-333333333399" } })))).toBe(400);
    db.seed("finance_funds", [{ id: ROOF, organization: ORG, name: "Roof", kind: "special_assessment", status: "closed" }]);
    expect(await status(routes.map(ev({ body: { orgId: ORG, fundId: ROOF, payoutAccountId: PA_DEF } })))).toBe(409);
    expect(audits).toHaveLength(0);
  });
});

describe("mapping a fund in live mode (6.5)", () => {
  it("is refused unless FUND_ROUTING_LIVE=1", async () => {
    db.one("hoa_organizations", ORG)!.payments_test_mode = false;
    const prior = process.env.FUND_ROUTING_LIVE;
    delete process.env.FUND_ROUTING_LIVE;
    try {
      const err = await routes.map(ev({ body: { orgId: ORG, fundId: RES, payoutAccountId: PA_SAV } })).catch((e: any) => e);
      expect(err).toMatchObject({ statusCode: 409, data: { reason: "live_mode" } });
      expect(db.one("finance_funds", RES)!.payout_account ?? null).toBeNull();
      process.env.FUND_ROUTING_LIVE = "1";
      await routes.map(ev({ body: { orgId: ORG, fundId: RES, payoutAccountId: PA_SAV } }));
      expect(db.one("finance_funds", RES)!.payout_account).toBe(PA_SAV);
    } finally {
      if (prior === undefined) delete process.env.FUND_ROUTING_LIVE;
      else process.env.FUND_ROUTING_LIVE = prior;
    }
  });
});

describe("removing a bank account", () => {
  const remove = (id: string) => routes.remove(ev({ query: { orgId: ORG }, params: { id } }));

  it("is refused for the default account", async () => {
    const err = await remove(PA_DEF).catch((e) => e);
    expect(err).toMatchObject({ statusCode: 409, data: { reason: "default" } });
    expect(s.deleteExternalAccount).not.toHaveBeenCalled();
  });

  it("is refused while a fund maps to it", async () => {
    db.one("finance_funds", RES)!.payout_account = PA_SAV;
    const err = await remove(PA_SAV).catch((e) => e);
    expect(err).toMatchObject({ statusCode: 409, data: { reason: "mapped" } });
    expect(s.deleteExternalAccount).not.toHaveBeenCalled();
  });

  it("is refused while routed payouts owe it (planRoutes' owed), a carried refund included", async () => {
    routedWithMoney();
    // Reserve's $106.67 is available and not yet sent to the savings account.
    let err = await remove(PA_SAV).catch((e) => e);
    expect(err).toMatchObject({ statusCode: 409, data: { reason: "owed", owedCents: 10667 } });

    // Sent, then refunded after it left: −$106.67 carried against the account's next collections.
    db.seed("stripe_payouts", [{ id: "po-r", organization: ORG, payout_account: PA_SAV, route_key: "r1", route_lines: [{ fund: RES, cents: 10667 }], status: "paid", date_created: "2026-12-08T14:00:00Z" }]);
    db.seed("payment_allocations", [{ id: "al-r", organization: ORG, transaction: "tx-1", fund: RES, kind: "refund", amount: -106.67, date: "2026-12-09" }]);
    err = await remove(PA_SAV).catch((e) => e);
    expect(err).toMatchObject({ statusCode: 409, data: { reason: "owed", owedCents: -10667 } });
    expect(s.deleteExternalAccount).not.toHaveBeenCalled();
  });

  it("removes an unmapped, owed-nothing account in Stripe and marks the row removed", async () => {
    const r = await remove(PA_SAV);
    expect(r).toEqual({ removed: PA_SAV });
    expect(s.deleteExternalAccount).toHaveBeenCalledWith(ACCT, "ba_savings");
    expect(db.one("payout_accounts", PA_SAV)).toMatchObject({ status: "removed", is_default: false, removed_at: expect.any(String) });
    expect(audits[0]).toMatchObject({ payload: { action: "removed", payout_account: PA_SAV } });
  });
});

describe("default account and the read", () => {
  it("makes an active account the default in Stripe; the rows follow", async () => {
    await routes.patch(ev({ body: { orgId: ORG, isDefault: true }, params: { id: PA_SAV } }));
    expect(s.updateExternalAccount).toHaveBeenCalledWith(ACCT, "ba_savings", { default_for_currency: true });
    expect(db.one("payout_accounts", PA_SAV)!.is_default).toBe(true);
    expect(db.one("payout_accounts", PA_DEF)!.is_default).toBe(false);
    expect(audits[0]).toMatchObject({ payload: { action: "default" } });
  });

  it("GET: the map, each account's owed, and the waiting money", async () => {
    routedWithMoney();
    db.seed("payment_transactions", [
      { id: "tx-2", organization: ORG, method: "online", status: "succeeded", amount: 100, available_on: null, date_created: "2026-12-10T10:00:00Z" },
    ]);
    db.seed("payment_allocations", [{ id: "al-3", organization: ORG, transaction: "tx-2", fund: RES, kind: "payment", amount: 100, date: "2026-12-10" }]);
    const r = await routes.get(ev({ query: { orgId: ORG } }));
    expect(r).toMatchObject({ routing: "routed", canChange: true, testMode: true });
    expect(r.funds.find((f: any) => f.id === RES)).toMatchObject({ payoutAccountId: PA_SAV, withDefault: false });
    expect(r.funds.find((f: any) => f.id === OP)).toMatchObject({ payoutAccountId: null, withDefault: true, defaultAccountId: PA_DEF });
    expect(r.accounts.find((a: any) => a.id === PA_SAV)).toMatchObject({ owedCents: 10667, fundIds: [RES] });
    // Operating: $426.66 + ($3.00 − $4.29 − $0.98) = $424.39.
    expect(r.accounts.find((a: any) => a.id === PA_DEF)).toMatchObject({ owedCents: 42439, isDefault: true });
    expect(r.waiting).toEqual({ cents: 10000, clearsBy: null });
    expect(JSON.stringify(r)).not.toMatch(/stripe_external_account_id|ba_default/);
  });

  it("GET: a returned bank payment that never cleared adds nothing to the waiting money (8.3)", async () => {
    routedWithMoney();
    db.seed("payment_transactions", [
      { id: "tx-2", organization: ORG, method: "online", status: "succeeded", amount: 100, available_on: null, date_created: "2026-12-10T10:00:00Z" },
      { id: "tx-ret", organization: ORG, method: "online", status: "failed", amount: 180, available_on: null, date_created: "2026-12-10T11:00:00Z" },
    ]);
    db.seed("payment_allocations", [
      { id: "al-3", organization: ORG, transaction: "tx-2", fund: RES, kind: "payment", amount: 100, date: "2026-12-10" },
      { id: "al-ret", organization: ORG, transaction: "tx-ret", fund: OP, kind: "payment", amount: 180, date: "2026-12-10" },
      { id: "al-ret-back", organization: ORG, transaction: "tx-ret", fund: OP, kind: "refund", amount: -180, date: "2026-12-12" },
    ]);
    const r = await routes.get(ev({ query: { orgId: ORG } }));
    expect(r.waiting).toEqual({ cents: 10000, clearsBy: null });
  });

  it("GET adopts the bank accounts Stripe already has on first read", async () => {
    db.rows.set("payout_accounts", []);
    s.listExternalAccounts.mockResolvedValueOnce({ data: [ba({ id: "ba_onboard", last4: "4321", default_for_currency: true }), { id: "card_1", object: "card" }] });
    const r = await routes.get(ev({ query: { orgId: ORG } }));
    expect(r.accounts).toHaveLength(1);
    expect(r.accounts[0]).toMatchObject({ last4: "4321", isDefault: true, status: "active" });
  });
});

describe("who may", () => {
  const writes = () => [
    add({ token: "btok_1TestToken" }),
    routes.map(ev({ body: { orgId: ORG, fundId: RES, payoutAccountId: PA_SAV } })),
    routes.remove(ev({ query: { orgId: ORG }, params: { id: PA_SAV } })),
    routes.patch(ev({ body: { orgId: ORG, isDefault: true }, params: { id: PA_SAV } })),
  ];

  it("the Treasurer reads but does not change", async () => {
    who = "treasurer";
    const r = await routes.get(ev({ query: { orgId: ORG } }));
    expect(r.canChange).toBe(false);
    for (const w of writes()) expect(await status(w)).toBe(403);
  });

  it("an owner neither reads nor changes", async () => {
    who = "owner";
    expect(await status(routes.get(ev({ query: { orgId: ORG } })))).toBe(403);
    for (const w of writes()) expect(await status(w)).toBe(403);
    expect(s.createExternalAccount).not.toHaveBeenCalled();
    expect(db.one("finance_funds", RES)!.payout_account).toBeNull();
  });

  it("the demo is read only", async () => {
    demo = true;
    for (const w of writes()) expect(await status(w)).toBe(403);
    expect(await status(routes.get(ev({ query: { orgId: ORG } })))).toBe(200);
  });
});

describe("the operator switch", () => {
  const flip = (mode: "routed" | "sweep") => routes.switch(ev({ body: { mode }, params: { id: ORG } }));

  it("refuses while an active fund has no account of its own", async () => {
    const err = await flip("routed").catch((e) => e);
    expect(err).toMatchObject({ statusCode: 409, data: { reason: "unmapped_fund", fundIds: [RES] } });
    expect(err.message).toContain("Reserve savings");
    expect(s.accountsUpdate).not.toHaveBeenCalled();
    expect(db.one("hoa_organizations", ORG)!.fund_routing).toBe("sweep");
  });

  it("refuses a fund mapped to an account Stripe has not cleared", async () => {
    db.one("finance_funds", RES)!.payout_account = PA_SAV;
    db.one("payout_accounts", PA_SAV)!.status = "failing";
    expect((await flip("routed").catch((e) => e)).data.reason).toBe("account_not_active");
    expect(s.accountsUpdate).not.toHaveBeenCalled();
  });

  it("sets a manual payout schedule, fund_routing = routed and fund_routing_from", async () => {
    db.one("finance_funds", RES)!.payout_account = PA_SAV;
    const r = await flip("routed");
    expect(s.accountsUpdate).toHaveBeenCalledWith(ACCT, { settings: { payouts: { schedule: { interval: "manual" } } } }, { idempotencyKey: "ops:key" });
    const org = db.one("hoa_organizations", ORG)!;
    expect(org.fund_routing).toBe("routed");
    expect(org.fund_routing_from).toEqual(expect.any(String));
    expect(r.audit).toMatchObject({ organization: ORG, after: { fund_routing: "routed", payout_schedule: "manual" } });
    // Again: unchanged, Stripe not asked twice.
    await flip("routed");
    expect(s.accountsUpdate).toHaveBeenCalledTimes(1);
  });

  it("refuses live mode unless FUND_ROUTING_LIVE=1", async () => {
    db.one("finance_funds", RES)!.payout_account = PA_SAV;
    // A live platform, and the community not in test mode.
    process.env.STRIPE_MODE = "live";
    db.one("hoa_organizations", ORG)!.payments_test_mode = false;
    expect((await flip("routed").catch((e) => e)).data.reason).toBe("live_mode");
    process.env.FUND_ROUTING_LIVE = "1";
    await flip("routed");
    expect(s.accountsUpdate).toHaveBeenCalledTimes(1);
  });

  it("back to sweep: refused while routing owes available money, then daily automatic", async () => {
    routedWithMoney();
    expect((await flip("sweep").catch((e) => e)).data.reason).toBe("still_owed");
    // The day's payouts went out.
    db.seed("stripe_payouts", [
      { id: "po-r", organization: ORG, payout_account: PA_SAV, route_key: "r1", route_lines: [{ fund: RES, cents: 10667 }], status: "paid", date_created: "2026-12-08T14:00:00Z" },
      { id: "po-o", organization: ORG, payout_account: PA_DEF, route_key: "r2", route_lines: [{ fund: OP, cents: 42439 }], status: "paid", date_created: "2026-12-08T14:00:00Z" },
    ]);
    await flip("sweep");
    expect(s.accountsUpdate).toHaveBeenCalledWith(ACCT, { settings: { payouts: { schedule: { interval: "daily" } } } }, { idempotencyKey: "ops:key" });
    expect(db.one("hoa_organizations", ORG)!.fund_routing).toBe("sweep");
  });
});
