/**
 * The daily routed-payouts job (docs/spec-fund-routing.md §4.7, §4.8, §8;
 * package 6.2b): core/server/utils/route-payouts.ts, the cron route
 * core/server/api/money/route-payouts/run.ts, `bookPayout` on routed rows,
 * books rules 17 and 25, and the lost-dispute read.
 *
 * Stripe is a hand-made fake (its payouts honour idempotency keys as Stripe
 * does); Directus is the stateful in-memory double.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import { MemoryDirectus } from "./support/memory-directus";
import { memoryBatch } from "./support/memory-batch";
import { checkBooks, type BooksRows } from "#core/shared/money/books-check";
import { planRoutes, routeKey } from "#core/shared/funds/routing";
import { buildPack, packProblems, type PackRows } from "#core/shared/money/bookkeeper-pack";

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

const { routeKeyRefusal, runRoutePayouts, routeReadFrom, routeReadSpecs, stripeDebitFor } = await import("#core/server/utils/route-payouts");
const { bookPayout } = await import("#core/server/utils/payouts");

const ORG = "11111111-1111-4111-8111-111111111111";
const ACCT = "acct_1Route";
const OP = "22222222-2222-4222-8222-222222222201";
const RES = "22222222-2222-4222-8222-222222222202";
const ROOF = "22222222-2222-4222-8222-222222222203";
const PA_DEF = "33333333-3333-4333-8333-333333333301";
const PA_SAV = "33333333-3333-4333-8333-333333333302";
const DAY1 = new Date("2026-12-08T15:00:00Z"); // 10:00 in New York: Dec 8
const DAY1_LATER = new Date("2026-12-08T20:00:00Z");
const DAY2 = new Date("2026-12-09T15:00:00Z");

let db: MemoryDirectus;

/** Stripe's side, as the fake answers it. */
interface FakeState {
  available: number;
  btxns: any[];
  charges: Record<string, any>;
  disputes: Record<string, any[]>;
  appFees: Record<string, any>;
}
let state: FakeState;
let made: Map<string, any>;

function fakeStripe() {
  let n = 0;
  return {
    balance: { retrieve: vi.fn(async () => ({ available: [{ currency: "usd", amount: state.available }] })) },
    balanceTransactions: { list: vi.fn(async () => ({ data: state.btxns, has_more: false })) },
    charges: { retrieve: vi.fn(async (id: string) => state.charges[id] ?? { id, refunds: { data: [] }, amount_refunded: 0, disputed: false }) },
    disputes: { list: vi.fn(async ({ charge }: { charge: string }) => ({ data: state.disputes[charge] ?? [] })) },
    applicationFees: { retrieve: vi.fn(async (id: string) => state.appFees[id] ?? { id, amount_refunded: 0 }) },
    payouts: {
      // Stripe's idempotency: the same key answers the same payout.
      create: vi.fn(async (params: any, o: { idempotencyKey: string; stripeAccount: string }) => {
        const prior = made.get(o.idempotencyKey);
        if (prior) {
          if (prior.amount !== params.amount) throw Object.assign(new Error("Keys for idempotent requests can only be used with the same parameters"), { type: "idempotency_error" });
          return prior;
        }
        // Spend the balance as Stripe does.
        state.available -= params.amount;
        const p = {
          id: `po_${++n}_${params.destination}`, object: "payout", amount: params.amount, currency: "usd", status: "pending", automatic: false, livemode: false,
          destination: params.destination, metadata: params.metadata, arrival_date: 1765843200, method: params.method,
        };
        made.set(o.idempotencyKey, p);
        return p;
      }),
      list: vi.fn(async () => ({ data: [...made.values()] })),
    },
    accounts: { retrieveExternalAccount: vi.fn(async (_a: string, id: string) => ({ id, last4: id === "ba_savings" ? "6789" : "4321" })) },
  };
}
let stripe: ReturnType<typeof fakeStripe>;

const read = () => memoryBatch(db, { m2o: { "payment_allocations.transaction": "payment_transactions" } }) as unknown as (s: Record<string, any>) => Promise<Record<string, any[]>>;
const org = () => db.one("hoa_organizations", ORG)! as any;
const run = (now: Date, apply = true) => runRoutePayouts({ directus: db, stripe: stripe as never, read: read(), org: org(), apply, now });

function seed() {
  db = new MemoryDirectus({ stripe_payouts: ["stripe_payout_id", "route_key"], route_runs: ["run_key"], payout_accounts: ["stripe_external_account_id"] });
  db.seed("hoa_organizations", [
    { id: ORG, name: "Lenox", slug: "lenox", timezone: "America/New_York", stripe_connect_account_id: ACCT, payments_test_mode: true, fund_routing: "routed", fund_routing_from: "2026-12-01T00:00:00.000Z" },
  ]);
  db.seed("finance_funds", [
    { id: OP, organization: ORG, name: "Operating", kind: "operating", status: "active", payout_account: null, date_created: "2026-01-01" },
    { id: RES, organization: ORG, name: "Reserve savings", kind: "reserve", status: "active", payout_account: PA_SAV, date_created: "2026-01-01" },
    { id: ROOF, organization: ORG, name: "Roof assessment", kind: "special_assessment", status: "active", payout_account: PA_SAV, date_created: "2026-01-01" },
  ]);
  db.seed("payout_accounts", [
    { id: PA_DEF, organization: ORG, stripe_external_account_id: "ba_default", last4: "4321", bank_name: "Truist", is_default: true, status: "active", livemode: false },
    { id: PA_SAV, organization: ORG, stripe_external_account_id: "ba_savings", last4: "6789", bank_name: "Truist", is_default: false, status: "active", livemode: false },
  ]);
}

/** §4.5's one payment: $536.33 by bank, Operating $426.66, Reserve $106.67, owner's fee $3.00, Stripe $4.29, platform $0.98. */
function onePayment(over: Record<string, unknown> = {}, id = "tx-1") {
  db.seed("payment_transactions", [
    {
      // The webhook leaves an online payment's method empty: the job must still count it.
      id, organization: ORG, method: null, status: "succeeded", amount: 536.33, net_amount: 536.33, convenience_fee: 3, stripe_fee: 4.29, platform_fee: 0.98,
      available_on: "2026-12-05", stripe_charge_id: `ch_${id}`, stripe_payment_intent_id: `pi_${id}`, disputed: "none", date_created: "2026-12-02T10:00:00Z", ...over,
    },
  ]);
  db.seed("payment_allocations", [
    { id: `${id}-op`, organization: ORG, transaction: id, fund: OP, kind: "payment", amount: 426.66, date: "2026-12-02" },
    { id: `${id}-res`, organization: ORG, transaction: id, fund: RES, kind: "payment", amount: 106.67, date: "2026-12-02" },
  ]);
}

beforeEach(() => {
  vi.clearAllMocks();
  seed();
  state = { available: 53106, btxns: [], charges: {}, disputes: {}, appFees: {} };
  made = new Map();
  stripe = fakeStripe();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

const payouts = () => db.all("stripe_payouts", { organization: { _eq: ORG } });
const runs = () => db.all("route_runs", { organization: { _eq: ORG } });

function booksRows(): BooksRows {
  return {
    community: { ...(org() as object) } as never,
    charges: [],
    transactions: db.all("payment_transactions") as never,
    allocations: db.all("payment_allocations") as never,
    funds: db.all("finance_funds") as never,
    expenses: [],
    transfers: [],
    payouts: payouts() as never,
    routing: { accounts: db.all("payout_accounts") as never, runs: runs() as never },
  };
}
const rule = (now: Date, n: number) => checkBooks(booksRows(), { mode: "test", now }).rules.find((r) => r.rule === n)!;

describe("which payments the job counts", () => {
  it("counts an online payment with no method or method online, never a check", () => {
    const f = routeReadSpecs(ORG, "2026-12-01T00:00:00Z").routePayments.filter;
    const ok = (row: Record<string, unknown>) => f._or.some((c: any) => ("_null" in c.method ? row.method == null : row.method === c.method._eq));
    expect(ok({ method: null })).toBe(true);
    expect(ok({ method: "online" })).toBe(true);
    expect(ok({ method: "check" })).toBe(false);
  });
});

describe("a payment with an Operating line and a Reserve line", () => {
  it("makes two payouts of the right amounts, one to each account, and books rules 17 and 25 are green", async () => {
    onePayment();
    const r = await run(DAY1);
    expect(r.status).toBe("sent");
    expect(stripe.payouts.create).toHaveBeenCalledTimes(2);

    const byDest = Object.fromEntries(stripe.payouts.create.mock.calls.map(([p, o]: any[]) => [p.destination, { p, o }]));
    // Reserve's account first (restricted first), its dues at full value.
    expect(stripe.payouts.create.mock.calls[0]![0].destination).toBe("ba_savings");
    expect(byDest.ba_savings.p).toMatchObject({ amount: 10667, currency: "usd", method: "standard", metadata: { org: ORG, route_key: routeKey(ORG, "2026-12-08", PA_SAV), run: r.runId } });
    expect(byDest.ba_savings.o).toEqual({ stripeAccount: ACCT, idempotencyKey: routeKey(ORG, "2026-12-08", PA_SAV) });
    // Operating carries the fees: 426.66 + 3.00 − 4.29 − 0.98.
    expect(byDest.ba_default.p.amount).toBe(42439);
    expect(byDest.ba_default.o.idempotencyKey).toBe(routeKey(ORG, "2026-12-08", PA_DEF));

    const rows = payouts();
    expect(rows).toHaveLength(2);
    const sav = rows.find((p) => p.payout_account === PA_SAV)!;
    expect(sav).toMatchObject({ automatic: false, route_key: routeKey(ORG, "2026-12-08", PA_SAV), route_lines: [{ fund: RES, cents: 10667 }], amount: 106.67, status: "pending" });
    const def = rows.find((p) => p.payout_account === PA_DEF)!;
    expect(def.route_lines).toEqual([{ fund: OP, cents: 42439 }]);

    // The run was written before sending and finished as sent.
    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({ run_date: "2026-12-08", run_key: `${ORG}:2026-12-08:1`, available_cents: 53106, status: "sent" });
    const createOps = db.ops.filter((o) => o.op === "createItem").map((o) => o.collection);
    expect(createOps[0]).toBe("route_runs");

    expect(rule(DAY1, 17)).toMatchObject({ ok: true, checked: 2 });
    expect(rule(DAY1, 25)).toMatchObject({ ok: true });
    expect(rule(DAY1, 25).checked).toBeGreaterThan(0);
  });

  it("the 6.1 invariant holds on the job's read: never more than available, restricted first when short", async () => {
    onePayment();
    onePayment({ available_on: "2026-12-06", stripe_charge_id: "ch_tx-2" }, "tx-2");
    state.available = 30000; // short: owed 2 × 53106
    const r = await run(DAY1, false);
    const plan = r.plan!;
    const total = plan.routes.reduce((s, x) => s + x.cents, 0);
    expect(total).toBeLessThanOrEqual(30000);
    expect(total + plan.held.reduce((s, h) => s + h.cents, 0) + plan.carried.filter((c) => c.reason === "under_minimum").reduce((s, c) => s + c.cents, 0)).toBe(30000);
    const sav = plan.routes.find((x) => x.accountId === PA_SAV)!;
    expect(sav.cents).toBe(2 * 10667); // Reserve whole before Operating gets anything
    expect(plan.routes.find((x) => x.accountId === PA_DEF)!.cents).toBe(30000 - 2 * 10667);

    // Balance covers it: Σ routes = Σ positive owed.
    state.available = 999_999;
    const all = (await run(DAY1, false)).plan!;
    expect(all.routes.reduce((s, x) => s + x.cents, 0)).toBe(Object.values(all.owedByAccount).reduce((s, v) => s + Math.max(0, v), 0));
    expect(all.notOurs).toBe(999_999 - 2 * 53106);
  });
});

describe("replay and idempotency", () => {
  it("two runs on one day send once; the second plans what is left and sends nothing twice", async () => {
    onePayment();
    await run(DAY1);
    expect(stripe.payouts.create).toHaveBeenCalledTimes(2);
    const second = await run(DAY1_LATER);
    expect(stripe.payouts.create).toHaveBeenCalledTimes(2);
    expect(second.sends).toEqual([]);
    expect(second.status).toBe("held");
    expect(payouts()).toHaveLength(2);
    expect(runs().map((r) => r.run_key).sort()).toEqual([`${ORG}:2026-12-08:1`, `${ORG}:2026-12-08:2`]);

    // New money the same day waits for tomorrow: one payout per account per day.
    onePayment({ available_on: "2026-12-08", stripe_charge_id: "ch_tx-3" }, "tx-3");
    state.available += 53106;
    const third = await run(DAY1_LATER);
    expect(third.sends.every((s) => s.skipped === "already_today")).toBe(true);
    expect(stripe.payouts.create).toHaveBeenCalledTimes(2);
    expect(rule(DAY1_LATER, 25).ok).toBe(true);
    const next = await run(DAY2);
    expect(stripe.payouts.create).toHaveBeenCalledTimes(4);
    expect(next.sends.map((s) => s.cents).sort((a, b) => a - b)).toEqual([10667, 42439]);
    expect(rule(DAY2, 25).ok).toBe(true);
  });

  it("a payout Stripe made before a run stopped is found by its key, stored once, not sent again", async () => {
    onePayment();
    // The run stops after Stripe made the payouts, before our rows were written.
    const realCreate = db.request.bind(db);
    let stop = false;
    vi.spyOn(db, "request").mockImplementation(async (op: any) => {
      if (stop && op.op === "createItem" && op.collection === "stripe_payouts") throw new Error("process died");
      return realCreate(op);
    });
    stop = true;
    await run(DAY1);
    expect(payouts()).toHaveLength(0);
    expect(made.size).toBe(2);
    stop = false;
    // Stripe made the payouts and their rows were not stored: the run stays `planned` for the next
    // run's recovery (6.5: marked `partial` it was never recovered, and the next day paid again).
    expect(runs()[0]!.status).toBe("planned");
    const again = await run(DAY1_LATER);
    expect(again.recovered).toBe(2);
    expect(payouts()).toHaveLength(2);
    expect(stripe.payouts.create).toHaveBeenCalledTimes(2);
    expect(rule(DAY1_LATER, 25).failures).toEqual([]);
  });

  it("a dry run writes nothing, here or at Stripe", async () => {
    onePayment({ available_on: null });
    state.btxns = [{ id: "txn_1", type: "payment", source: "ch_tx-1", available_on: Math.floor(Date.parse("2026-12-05T00:00:00Z") / 1000) }];
    const before = db.ops.length;
    const r = await run(DAY1, false);
    expect(r.status).toBe("dry");
    expect(r.refreshed).toBe(1);
    expect(r.sends.map((s) => s.cents).sort((a, b) => a - b)).toEqual([10667, 42439]);
    expect(stripe.payouts.create).not.toHaveBeenCalled();
    expect(db.ops.slice(before).filter((o) => o.op !== "readItems")).toEqual([]);
    expect(db.one("payment_transactions", "tx-1")!.available_on).toBeNull();
    expect(runs()).toHaveLength(0);
  });

  it("fills available_on from Stripe's balance transactions, and waits for money not yet available", async () => {
    onePayment({ available_on: null });
    state.btxns = [{ id: "txn_1", type: "payment", source: "ch_tx-1", available_on: Math.floor(Date.parse("2026-12-10T00:00:00Z") / 1000) }];
    const r = await run(DAY1);
    expect(db.one("payment_transactions", "tx-1")!.available_on).toBe("2026-12-10");
    expect(r.sends).toEqual([]);
    expect(stripe.payouts.create).not.toHaveBeenCalled();
    expect(r.plan!.notOurs).toBe(53106); // in the balance (a test top-up would be too), not owed yet
  });
});

describe("payout webhooks on routed rows", () => {
  it("payout.paid updates each routed row and keeps its route lines", async () => {
    onePayment();
    await run(DAY1);
    for (const p of made.values()) {
      const r = await bookPayout({ directus: db, stripe: stripe as never, payout: { ...p, status: "paid" }, account: ACCT });
      expect(r.status).toBe("paid");
    }
    const rows = payouts();
    expect(rows.every((p) => p.status === "paid")).toBe(true);
    expect(rows.find((p) => p.payout_account === PA_SAV)!.route_lines).toEqual([{ fund: RES, cents: 10667 }]);
    expect(rows.find((p) => p.payout_account === PA_DEF)!.route_lines).toEqual([{ fund: OP, cents: 42439 }]);
    expect(rule(DAY1, 25).ok).toBe(true);
  });

  it("an event that beats the job's write fills the route fields from the metadata and the run's plan", async () => {
    onePayment();
    // The job's own row write is lost; the webhook stores the payout first.
    const real = db.request.bind(db);
    vi.spyOn(db, "request").mockImplementation(async (op: any) => {
      if (op.op === "createItem" && op.collection === "stripe_payouts" && op.data?.route_key) {
        const p = [...made.values()].find((x) => x.metadata.route_key === op.data.route_key)!;
        await bookPayout({ directus: { request: real }, stripe: stripe as never, payout: p, account: ACCT });
      }
      return real(op);
    });
    await run(DAY1);
    const rows = payouts();
    expect(rows).toHaveLength(2);
    expect(rows.find((p) => p.payout_account === PA_SAV)).toMatchObject({ route_key: routeKey(ORG, "2026-12-08", PA_SAV), route_lines: [{ fund: RES, cents: 10667 }] });
    expect(rule(DAY1, 25).ok).toBe(true);
  });

  it("an event naming another community's payout account in its metadata gets no account (6.5 security review)", async () => {
    const OTHER_PA = "33333333-3333-4333-8333-333333333399";
    db.seed("payout_accounts", [{ id: OTHER_PA, organization: "99999999-9999-4999-8999-999999999999", stripe_external_account_id: "ba_other", status: "active", is_default: true }]);
    db.seed("stripe_payouts", [{ id: "po-row", organization: ORG, stripe_payout_id: "po_x", stripe_account: ACCT, amount: 10, status: "pending", automatic: false }]);
    const key = routeKey(ORG, "2026-12-08", OTHER_PA);
    await bookPayout({
      directus: db, stripe: stripe as never, account: ACCT,
      payout: { id: "po_x", object: "payout", amount: 1000, currency: "usd", status: "pending", automatic: false, livemode: false, arrival_date: 1765843200, metadata: { route_key: key, payout_account: OTHER_PA } } as never,
    });
    const row = db.one("stripe_payouts", "po-row")!;
    expect(row.payout_account ?? null).toBeNull();
    expect(row.route_key).toBe(key);
  });

  it("payout.failed: the row fails, its account becomes failing, it gets nothing, and the next day's plan owes it again", async () => {
    onePayment();
    await run(DAY1);
    const sav = [...made.values()].find((p) => p.destination === "ba_savings")!;
    const r = await bookPayout({ directus: db, stripe: stripe as never, payout: { ...sav, status: "failed", failure_message: "The bank account has been closed.", failure_code: "account_closed" }, account: ACCT });
    expect(r.failedNow).toBe(true);
    expect(payouts().find((p) => p.payout_account === PA_SAV)!.status).toBe("failed");
    expect(db.one("payout_accounts", PA_SAV)).toMatchObject({ status: "failing", failure_message: "The bank account has been closed." });
    state.available += 10667; // Stripe returns the money to the balance

    const next = await run(DAY2);
    expect(next.plan!.owedByAccount[PA_SAV]).toBe(10667);
    expect(next.plan!.held).toEqual([{ accountId: PA_SAV, cents: 10667, reason: "failing" }]);
    expect(next.problems).toContainEqual({ code: "account_failing", accountId: PA_SAV, cents: 10667 });
    expect(next.sends.find((s) => s.accountId === PA_SAV)).toBeUndefined();
    expect(stripe.payouts.create).toHaveBeenCalledTimes(2); // nothing new: Operating was already paid
    expect(rule(DAY2, 17).ok).toBe(true);
    expect(rule(DAY2, 25).ok).toBe(true);
  });
});

describe("keys", () => {
  it("refuses a live key unless the community is live and FUND_ROUTING_LIVE=1", () => {
    expect(routeKeyRefusal({ mode: "test", key: "sk_test_abc", liveFlag: undefined })).toBeNull();
    expect(routeKeyRefusal({ mode: "test", key: "sk_live_abc", liveFlag: "1" })).toMatch(/live Stripe key for a test-mode community/);
    expect(routeKeyRefusal({ mode: "live", key: "sk_live_abc", liveFlag: undefined })).toMatch(/FUND_ROUTING_LIVE=1/);
    expect(routeKeyRefusal({ mode: "live", key: "sk_test_abc", liveFlag: "1" })).toMatch(/test Stripe key for a live-mode/);
    expect(routeKeyRefusal({ mode: "live", key: "rk_live_abc", liveFlag: "1" })).toBeNull();
    expect(routeKeyRefusal({ mode: "test", key: "", liveFlag: undefined })).toMatch(/No Stripe test key/);
  });
});

describe("the cron route", () => {
  const env = { live: process.env.FUND_ROUTING_LIVE };
  let handler: (e: H3Event) => Promise<any>;
  let platformLive: boolean;
  beforeEach(async () => {
    platformLive = false;
    delete process.env.FUND_ROUTING_LIVE;
    vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
    vi.stubGlobal("getQuery", (e: any) => e.query ?? {});
    vi.stubGlobal("getTypedDirectus", () => db);
    vi.stubGlobal("readItemsBatch", read());
    vi.stubGlobal("isStripeLiveMode", () => platformLive);
    vi.stubGlobal("useRuntimeConfig", () => ({ stripeSecretKeyTest: "sk_test_x", stripeSecretKeyLive: "sk_live_x" }));
    vi.stubGlobal("getStripeForMode", () => stripe);
    vi.doMock("#core/server/utils/job-heartbeat", () => ({ cronJobHandler: (_k: string, _o: unknown, h: unknown) => h }));
    handler = (await import("#core/server/api/money/route-payouts/run")).default as never;
  });
  afterEach(() => {
    if (env.live === undefined) delete process.env.FUND_ROUTING_LIVE;
    else process.env.FUND_ROUTING_LIVE = env.live;
    vi.unstubAllGlobals();
  });

  it("runs each routed community; ?dry=1 sends nothing", async () => {
    onePayment();
    const dry = await handler({ query: { dry: "1" } } as never);
    expect(dry).toMatchObject({ communities: 1, sent: 0, refused: 0 });
    expect(stripe.payouts.create).not.toHaveBeenCalled();
    const r = await handler({ query: {} } as never);
    expect(r).toMatchObject({ communities: 1, sent: 2, sentCents: 53106, refused: 0, failed: 0 });
  });

  it("refuses a live-mode community without FUND_ROUTING_LIVE=1", async () => {
    onePayment();
    platformLive = true;
    org().payments_test_mode = false;
    const r = await handler({ query: {} } as never);
    expect(r).toMatchObject({ refused: 1, sent: 0 });
    expect(r.runs[0].refused).toMatch(/FUND_ROUTING_LIVE=1/);
    expect(stripe.payouts.create).not.toHaveBeenCalled();
    process.env.FUND_ROUTING_LIVE = "1";
    expect(await handler({ query: {} } as never)).toMatchObject({ refused: 0, sent: 2 });
  });

  it("is scheduled daily at 14:00 UTC, and the ops health page knows the job", async () => {
    const crons = (await import("../../vercel.json")).default.crons as Array<{ path: string; schedule: string }>;
    const { OPS_JOBS } = await import("#core/shared/ops/jobs");
    const job = OPS_JOBS.find((j) => j.key === "route-payouts");
    expect(job).toMatchObject({ runner: "vercel", everyMinutes: 1440, source: "/api/money/route-payouts/run", schedule: "0 14 * * *" });
    expect(crons).toContainEqual({ path: "/api/money/route-payouts/run", schedule: job!.schedule });
  });
});

describe("refunds, disputes and returns in the read", () => {
  /** The webhook's takeBack for a lost card dispute: refund rows under dispute:<dp>, net 0, refunded, disputed lost. */
  function lostCardDispute() {
    onePayment({ net_amount: 0, status: "refunded", disputed: "lost", stripe_payment_method: "card" });
    db.seed("payment_allocations", [
      { id: "d-op", organization: ORG, transaction: "tx-1", fund: OP, kind: "refund", amount: -426.66, date: "2026-12-09", refund_ref: "dispute:dp_1" },
      { id: "d-res", organization: ORG, transaction: "tx-1", fund: RES, kind: "refund", amount: -106.67, date: "2026-12-09", refund_ref: "dispute:dp_1" },
    ]);
    // Stripe withdrew the disputed charge and its $15.00 fee.
    state.charges["ch_tx-1"] = { id: "ch_tx-1", refunds: { data: [] }, amount_refunded: 0, disputed: true, application_fee: "fee_1" };
    state.disputes["ch_tx-1"] = [{ id: "dp_1", balance_transactions: [{ amount: -53633, fee: 1500, created: Math.floor(Date.parse("2026-12-09T14:00:00Z") / 1000) }] }];
  }

  it("a lost card dispute is counted once: the webhook's refund rows, no second return row (6.2a's read double-counted it)", async () => {
    lostCardDispute();
    const rows = await read()({
      funds: { collection: "finance_funds", fields: ["id", "name", "kind", "status", "payout_account", "date_created"], filter: {}, limit: -1 },
      accounts: { collection: "payout_accounts", fields: ["id", "is_default", "status"], filter: {}, limit: -1 },
      ...routeReadSpecs(ORG, org().fund_routing_from),
    });
    const plain = routeReadFrom({ org: org(), funds: rows.funds!, accounts: rows.accounts!, read: rows, now: DAY2 })!;
    expect(plain.input.allocations.filter((a) => a.kind === "return")).toEqual([]);
    const owed = planRoutes(plain.input).owedByFund;
    expect(owed[RES]).toBe(0);

    // What 6.2a's read did: a synthesized return per fund on top of the refund rows.
    const doubled = planRoutes({
      ...plain.input,
      allocations: [...plain.input.allocations, ...plain.input.allocations.filter((a) => a.kind === "payment").map((a) => ({ ...a, kind: "return", cents: -a.cents, date: "2026-12-09" }))],
    }).owedByFund;
    expect(doubled[RES]).toBe(-10667); // Reserve "owed back" money it never kept

    // The job's read adds Stripe's side: Operating carries the dispute fee and the owner's fee given back.
    const r = await run(DAY2, false);
    expect(r.debits).toEqual([{ paymentId: "tx-1", kind: "dispute_fee", cents: 1800, date: "2026-12-09" }]);
    expect(r.plan!.owedByFund[RES]).toBe(0);
    // The balance moved +531.06 then −551.33: −20.27, all Operating's.
    expect(r.plan!.owedByFund[OP]).toBe(53106 - 55133);
  });

  it("a lost dispute after the money was routed: Reserve's account carries its share back, Operating the fees", async () => {
    onePayment();
    await run(DAY1);
    db.one("payment_transactions", "tx-1")!.status = "refunded";
    db.one("payment_transactions", "tx-1")!.net_amount = 0;
    db.one("payment_transactions", "tx-1")!.disputed = "lost";
    db.seed("payment_allocations", [
      { id: "d-op", organization: ORG, transaction: "tx-1", fund: OP, kind: "refund", amount: -426.66, date: "2026-12-09", refund_ref: "dispute:dp_1" },
      { id: "d-res", organization: ORG, transaction: "tx-1", fund: RES, kind: "refund", amount: -106.67, date: "2026-12-09", refund_ref: "dispute:dp_1" },
    ]);
    state.charges["ch_tx-1"] = { id: "ch_tx-1", refunds: { data: [] }, amount_refunded: 0, disputed: true };
    state.disputes["ch_tx-1"] = [{ id: "dp_1", balance_transactions: [{ amount: -53633, fee: 1500, created: Math.floor(Date.parse("2026-12-09T14:00:00Z") / 1000) }] }];
    state.available = 0;
    const r = await run(DAY2);
    expect(r.plan!.owedByAccount[PA_SAV]).toBe(-10667);
    expect(r.plan!.carried).toContainEqual({ accountId: PA_SAV, cents: -10667, reason: "negative" });
    // Operating: its dues and fee net were sent (42439); the dispute took its dues back, the owner's fee and Stripe's $15.00.
    expect(r.plan!.owedByAccount[PA_DEF]).toBe(-42666 - 300 - 1500);
    // Together: what the dispute took from a balance already paid out.
    expect(r.plan!.owedByAccount[PA_DEF] + r.plan!.owedByAccount[PA_SAV]).toBe(-55133);
    expect(stripe.payouts.create).toHaveBeenCalledTimes(2);
    expect(rule(DAY2, 25).ok).toBe(true);
  });

  it("an ACH return after success counts its rows and its return fee, not the payment twice", async () => {
    onePayment({ status: "failed", net_amount: 0, disputed: "lost", stripe_payment_method: "us_bank_account" });
    db.seed("payment_allocations", [
      { id: "f-op", organization: ORG, transaction: "tx-1", fund: OP, kind: "refund", amount: -426.66, date: "2026-12-09", refund_ref: "fail:pi_tx-1" },
      { id: "f-res", organization: ORG, transaction: "tx-1", fund: RES, kind: "refund", amount: -106.67, date: "2026-12-09", refund_ref: "fail:pi_tx-1" },
    ]);
    state.charges["ch_tx-1"] = { id: "ch_tx-1", refunds: { data: [] }, amount_refunded: 0, disputed: true };
    state.disputes["ch_tx-1"] = [{ id: "dp_ach", balance_transactions: [{ amount: -53633, fee: 400, created: Math.floor(Date.parse("2026-12-09T14:00:00Z") / 1000) }] }];
    const r = await run(DAY2, false);
    expect(r.plan!.owedByFund[RES]).toBe(0);
    expect(r.plan!.owedByFund[OP]).toBe(53106 - 53633 - 400);
    // A bank payment that failed while clearing booked nothing and is left out, fees and all.
    seed();
    onePayment({ status: "failed", available_on: null });
    db.all("payment_allocations").forEach((a) => (a.amount = 0));
    const none = await run(DAY2, false);
    expect(none.plan!.owedByFund[OP]).toBe(0);
  });

  it("an in-app refund: Operating gives back the owner's fee and gets the application fee back", () => {
    const d = stripeDebitFor({
      paymentId: "tx-1",
      refunds: [{ amount: 53633, status: "succeeded", created: 1765300000 }],
      disputeTxns: [],
      appFeeRefundedCents: 98,
      duesBackCents: 53333,
      timeZone: "America/New_York",
    });
    expect(d).toMatchObject({ paymentId: "tx-1", kind: "adjustment", cents: 300 - 98 });
    expect(stripeDebitFor({ paymentId: "x", refunds: [{ amount: 500, status: "failed" }], disputeTxns: [], appFeeRefundedCents: 0, duesBackCents: 0, timeZone: "UTC" })).toBeNull();
  });
});

describe("books rule 25 and the bookkeeper pack", () => {
  it("rule 25 names a payout whose lines do not add up, and a fund sent more than it brought in", async () => {
    onePayment();
    await run(DAY1);
    const sav = payouts().find((p) => p.payout_account === PA_SAV)!;
    sav.route_lines = [{ fund: RES, cents: 20000 }];
    sav.amount = 200;
    const r25 = rule(DAY1, 25);
    expect(r25.ok).toBe(false);
    expect(r25.failures.map((f) => f.message).join("\n")).toMatch(/Reserve savings: routed payouts sent it \$200\.00, its payments brought in \$106\.67/);
    expect(r25.failures.map((f) => f.message).join("\n")).toMatch(/its run planned \$106\.67/);
    sav.amount = 150;
    expect(rule(DAY1, 17).failures[0]!.message).toMatch(/its fund lines make \$200\.00, Stripe paid \$150\.00/);
  });

  it("the pack settles a routed payout by its fund lines and the payment is no longer on its way", async () => {
    onePayment();
    await run(DAY1);
    for (const p of made.values()) await bookPayout({ directus: db, stripe: stripe as never, payout: { ...p, status: "paid", arrival_date: Math.floor(Date.parse("2026-12-10T00:00:00Z") / 1000) }, account: ACCT });
    const rows: PackRows = {
      transactions: db.all("payment_transactions") as never,
      allocations: db.all("payment_allocations") as never,
      charges: [],
      funds: db.all("finance_funds") as never,
      payouts: payouts() as never,
      deposits: [],
      routedFrom: org().fund_routing_from,
    };
    const pack = buildPack(rows, "2026-12");
    expect(pack.settlements).toHaveLength(2);
    expect(pack.settlements.every((s) => s.differenceCents === 0 && !s.unread)).toBe(true);
    expect(pack.postings.filter((p) => p.kind === "route").map((p) => [p.fund, p.netCents]).sort()).toEqual([["Operating", 42439], ["Reserve savings", 10667]]);
    expect(pack.notSettled).toEqual([]);
    expect(packProblems(rows, pack)).toEqual([]);
  });
});

describe("6.5 review: never pay a fund money it is not owed", () => {
  it("a payment whose Stripe fee was never read waits; the job reads the fee from its balance transaction", async () => {
    onePayment({ stripe_fee: null });
    // No balance transaction found: the fee stays unknown and the payment waits (Operating would be paid $4.29 too much).
    const dry = await run(DAY1, false);
    expect(dry.sends).toEqual([]);
    expect(dry.plan!.owedByFund[OP]).toBe(0);

    state.btxns = [
      {
        id: "txn_1", type: "payment", source: "ch_tx-1", available_on: Math.floor(Date.parse("2026-12-05T00:00:00Z") / 1000), fee: 527,
        fee_details: [{ type: "stripe_fee", amount: 429 }, { type: "application_fee", amount: 98 }],
      },
    ];
    const r = await run(DAY1);
    expect(db.one("payment_transactions", "tx-1")!.stripe_fee).toBe(4.29);
    expect(db.one("payment_transactions", "tx-1")!.balance_transaction).toBe("txn_1");
    expect(r.sends.map((x) => x.cents).sort((a, b) => a - b)).toEqual([10667, 42439]);
    expect(rule(DAY1, 25).failures).toEqual([]);
  });

  it("routing switched off and on again: the earlier spell's payouts and moves do not count against new money", async () => {
    // The earlier spell: one payment, paid out in full on Dec 2.
    onePayment({ date_created: "2026-11-20T10:00:00Z", available_on: "2026-11-24" }, "tx-old");
    db.seed("stripe_payouts", [
      { id: "po-old-res", organization: ORG, stripe_payout_id: "po_old_res", amount: 106.67, status: "paid", automatic: false, payout_account: PA_SAV, route_key: routeKey(ORG, "2026-11-25", PA_SAV), route_lines: [{ fund: RES, cents: 10667 }], date_created: "2026-11-25T14:00:00Z" },
      { id: "po-old-op", organization: ORG, stripe_payout_id: "po_old_op", amount: 424.39, status: "paid", automatic: false, payout_account: PA_DEF, route_key: routeKey(ORG, "2026-11-25", PA_DEF), route_lines: [{ fund: OP, cents: 42439 }], date_created: "2026-11-25T14:00:00Z" },
    ]);
    db.seed("route_runs", [
      {
        id: "run-old", organization: ORG, run_date: "2026-11-25", run_key: `${ORG}:2026-11-25:1`, available_cents: 53106, status: "sent", date_created: "2026-11-25T14:00:00Z",
        plan: { routes: [{ accountId: PA_SAV, cents: 10667, lines: [{ fundId: RES, cents: 10667 }] }, { accountId: PA_DEF, cents: 42439, lines: [{ fundId: OP, cents: 42439 }] }], owedByFund: {}, map: [], accounts: [], operatingFundId: OP },
      },
    ]);
    // Switched back on Dec 1 (the seed's fund_routing_from); a new payment comes in.
    onePayment();
    const r = await run(DAY1);
    expect(r.sends.map((x) => x.cents).sort((a, b) => a - b)).toEqual([10667, 42439]);
    expect(r.plan!.carried).toEqual([]);
    expect(rule(DAY1, 25).failures).toEqual([]);
  });
});

describe("spec-fund-routing §13, end to end with Stripe mocked (the real money move was proved on payments-test)", () => {
  const at = (d: string) => new Date(`${d}T15:00:00Z`);
  const unix = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000);

  it("bank and card payments wait, then route Reserve's account $416.67 and Operating the rest; a Roof refund is carried and netted; rule 25 green throughout", async () => {
    // 3. $533.33 by bank (+$3.00 fee) and $630.00 by card (Roof mapped to Reserve's account).
    onePayment({ available_on: null });
    db.seed("payment_transactions", [
      {
        id: "tx-2", organization: ORG, method: null, status: "succeeded", amount: 630, net_amount: 630, convenience_fee: 0, stripe_fee: 18.57, platform_fee: 0,
        available_on: null, stripe_charge_id: "ch_tx-2", stripe_payment_intent_id: "pi_tx-2", disputed: "none", date_created: "2026-12-03T10:00:00Z",
      },
    ]);
    db.seed("payment_allocations", [
      { id: "tx-2-op", organization: ORG, transaction: "tx-2", fund: OP, kind: "payment", amount: 320, date: "2026-12-03" },
      { id: "tx-2-res", organization: ORG, transaction: "tx-2", fund: RES, kind: "payment", amount: 80, date: "2026-12-03" },
      { id: "tx-2-roof", organization: ORG, transaction: "tx-2", fund: ROOF, kind: "payment", amount: 230, date: "2026-12-03" },
    ]);
    state.available = 0;
    state.btxns = [
      { id: "txn_1", type: "payment", source: "ch_tx-1", available_on: unix("2026-12-10") },
      { id: "txn_2", type: "charge", source: "ch_tx-2", available_on: unix("2026-12-10") },
    ];

    // 4. Before availability: nothing sent, the money waits.
    const early = await run(at("2026-12-08"));
    expect(early.sends).toEqual([]);
    expect(stripe.payouts.create).not.toHaveBeenCalled();

    // Available: two payouts. Reserve's account 106.67 + 80 + 230; Operating 426.66 + 3 − 4.29 − 0.98 + 320 − 18.57.
    state.available = 53106 + 61143;
    const day = await run(at("2026-12-10"));
    expect(day.status).toBe("sent");
    const byAcct = Object.fromEntries(day.sends.map((x) => [x.accountId, x.cents]));
    expect(byAcct).toEqual({ [PA_SAV]: 41667, [PA_DEF]: 72582 });
    expect(day.sends.reduce((t, x) => t + x.cents, 0)).toBe(114249);
    expect(rule(at("2026-12-10"), 25).failures).toEqual([]);
    expect(rule(at("2026-12-10"), 17).ok).toBe(true);

    // Run again: nothing.
    await run(new Date("2026-12-10T20:00:00Z"));
    expect(stripe.payouts.create).toHaveBeenCalledTimes(2);

    // 5. The Roof line ($230) is refunded after its money left: Reserve's account carries −$230.
    db.seed("payment_allocations", [{ id: "tx-2-roof-back", organization: ORG, transaction: "tx-2", fund: ROOF, kind: "refund", amount: -230, date: "2026-12-11", refund_ref: "refund:re_1" }]);
    db.one("payment_transactions", "tx-2")!.net_amount = 400;
    state.charges["ch_tx-2"] = { id: "ch_tx-2", refunds: { data: [{ amount: 23000, status: "succeeded", created: unix("2026-12-11") }] }, amount_refunded: 23000, disputed: false, application_fee: null };
    const refunded = await run(at("2026-12-11"));
    expect(refunded.sends).toEqual([]);
    expect(refunded.plan!.carried).toContainEqual({ accountId: PA_SAV, cents: -23000, reason: "negative" });
    expect(refunded.debits).toEqual([]); // the dues came back from Roof; no fee of Operating's moved

    // The next Reserve collection nets it: Reserve's account gets nothing, Operating what the balance holds.
    onePayment({ available_on: "2026-12-12", stripe_charge_id: "ch_tx-3", date_created: "2026-12-12T10:00:00Z" }, "tx-3");
    state.available = 53106 - 23000; // Stripe took the refund from the new money
    const next = await run(at("2026-12-12"));
    expect(next.sends.map((x) => [x.accountId, x.cents])).toEqual([[PA_DEF, 30106]]);
    expect(next.plan!.carried).toContainEqual({ accountId: PA_SAV, cents: -12333, reason: "negative" });

    // 9. Books: rule 25 counts the three routed payouts and is green; rule 17 too.
    const r25 = rule(at("2026-12-12"), 25);
    expect(r25.failures).toEqual([]);
    expect(r25.checked).toBeGreaterThanOrEqual(3);
    expect(rule(at("2026-12-12"), 17).ok).toBe(true);
    // Never more than Stripe had, never more to a fund than it brought in.
    const sent = payouts().reduce((t, p) => t + Math.round(Number(p.amount) * 100), 0);
    expect(sent).toBe(114249 + 30106);
  });
});
