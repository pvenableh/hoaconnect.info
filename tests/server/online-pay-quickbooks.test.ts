/**
 * Paying online beside QuickBooks (docs/spec-quickbooks-push.md §4.1, §6, §10):
 * the quote every pay route reads (core/server/utils/pay-quote.ts
 * readPayContext) and what the planner writes for the payment.
 *
 * - C: a charge copied from QuickBooks is paid online, the app's own from
 *   before connecting is not; the payment is the app's and one Payment is
 *   planned on the copied invoice;
 * - B: every open charge is paid as usual;
 * - D: refused (`other_system_leads`);
 * - a QuickBooks outage never touches the payment route: it reads no
 *   connection and no outbox, and a failing link still pays.
 * - QUICKBOOKS_PUSH unset: as today, refused while QuickBooks leads.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let lock: typeof import("#core/server/utils/quickbooks");
let pay: typeof import("#core/server/utils/pay-quote");
let push: typeof import("#core/shared/quickbooks/push");

const F_OP = uuid(901);
const LINK = uuid(700);
const link = (over: Record<string, unknown> = {}) => ({ id: LINK, organization: ORG, realm_id: "123", mode: "quickbooks_leads", status: "live", offline_recorder: "app", push_from: "2026-11-01", push_state: "on", ...over });
const charge = (id: string, over: Record<string, unknown> = {}) => ({
  id, organization: ORG, member: ID.memberBob, unit: null, fund: null, request_type: "monthly_dues", title: "Dues", status: "active",
  amount: 300, amount_paid: 0, due_date: "2026-12-10", date_created: "2026-12-01T08:00:00.000Z", period_start: "2026-12-01", source: "schedule", source_id: null, metadata: null, qbo_id: null, ...over,
});
const APP = uuid(810);
const COPIED = uuid(811);

function db(links: Array<Record<string, unknown>>): Db {
  const base = seed();
  return {
    ...base,
    finance_funds: [{ id: F_OP, organization: ORG, name: "Operating", kind: "operating", status: "active" }],
    payment_requests: [
      charge(APP, { date_created: "2026-10-20T08:00:00.000Z", due_date: "2026-11-01" }),
      charge(COPIED, { source: "quickbooks", qbo_id: "inv-77", qbo_realm: "123", metadata: { qbo: { key: "qbo:123:Invoice:inv-77" } } }),
    ],
    payment_transactions: [],
    payment_allocations: [],
    quickbooks_links: links,
  };
}
const read = () => pay.readPayContext(ORG, ID.memberBob, { today: "2026-12-10" });

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  lock = await import("#core/server/utils/quickbooks");
  pay = await import("#core/server/utils/pay-quote");
  push = await import("#core/shared/quickbooks/push");
});
beforeEach(() => {
  process.env.QUICKBOOKS_PUSH = "1";
  state.db = db([link()]);
  fake.reset();
  lock.resetAccountingLeadCache();
});
afterEach(() => {
  delete process.env.QUICKBOOKS_PUSH;
  delete process.env.PAYMENT_OPTIONS;
});

describe("C: QuickBooks bills, members pay here", () => {
  it("only the charge copied from QuickBooks is paid online; the app's own from before connecting is not", async () => {
    const ctx = await read();
    expect(ctx.charges.map((c) => c.id)).toEqual([COPIED]);
    expect(Object.keys(ctx.chargeUnits)).toEqual([COPIED]);
  });

  it("the payment is the app's, and one Payment is planned on the copied invoice", () => {
    const plan = push.planPush({
      link: { realm: "123", mode: "quickbooks_leads", offlineRecorder: "app", pushFrom: "2026-11-01", environment: "demo", tracking: null },
      operatingFundId: F_OP,
      charges: [{ id: COPIED, memberId: ID.memberBob, unitId: null, fundId: null, requestType: "monthly_dues", title: "Dues", cents: 30000, day: "2026-12-01", due: "2026-12-10", status: "active", origin: "quickbooks", source: "quickbooks", qboId: "inv-77" }],
      transactions: [{ id: "tx-1", memberId: ID.memberBob, unitId: null, method: null, status: "succeeded", cents: 30000, day: "2026-12-11", livemode: false, origin: "app" }],
      allocations: [{ id: "a-1", transactionId: "tx-1", chargeId: COPIED, kind: "payment", cents: 30000, day: "2026-12-11" }],
      payouts: [],
      transfers: [],
      customers: [{ qboCustomerId: "cu-1", unitId: null, memberId: ID.memberBob, status: "confirmed" }],
      accounts: [
        { role: "item", fundId: null, requestType: null, qboId: "it-1" },
        { role: "clearing", fundId: null, requestType: null, qboId: "ac-clear" },
        { role: "receivable", fundId: null, requestType: null, qboId: "ac-ar" },
      ],
      outbox: [],
      holds: [],
    });
    expect(plan.intents.map((i) => [i.kind, i.dedupeKey])).toEqual([["payment", "pay:tx-1"]]);
    expect(plan.intents[0]!.record).toMatchObject({ entity: "Payment", customerId: "cu-1", lines: [{ invoiceId: "inv-77", cents: 30000 }] });
  });

  it("a link still confirming, or frozen, leaves every charge payable as before", async () => {
    for (const status of ["confirming", "frozen"]) {
      state.db.quickbooks_links = [link({ status })];
      lock.resetAccountingLeadCache();
      expect((await read()).charges.map((c) => c.id).sort()).toEqual([APP, COPIED].sort());
    }
  });
});

describe("B and D", () => {
  it("B: every open charge is paid as usual", async () => {
    state.db.quickbooks_links = [link({ mode: "app_leads" })];
    expect((await read()).charges.map((c) => c.id).sort()).toEqual([APP, COPIED].sort());
  });

  it("D: another system bills and takes payments: refused", async () => {
    process.env.PAYMENT_OPTIONS = "1";
    state.db.quickbooks_links = [];
    state.db.hoa_organizations = state.db.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, payment_setup: "other_system" } : o));
    await expect(read()).rejects.toMatchObject({ statusCode: 409, data: { reason: "other_system_leads" } });
  });
});

describe("a QuickBooks outage", () => {
  it("never touches the payment route: no connection or outbox is read, and a failing link still pays", async () => {
    state.db.quickbooks_links = [link({ status: "failing" })];
    const ctx = await read();
    expect(ctx.charges.map((c) => c.id)).toEqual([COPIED]);
    const named = fake.calls.map((c) => c.collection);
    for (const c of ["hoa_connections", "quickbooks_outbox", "quickbooks_holds", "quickbooks_sync_runs"]) expect(named).not.toContain(c);
    expect(fake.calls.filter((c) => !String(c.op).startsWith("read"))).toHaveLength(0);
  });
});

describe("QUICKBOOKS_PUSH unset", () => {
  it("as today: refused while QuickBooks leads, and every charge is paid without a link", async () => {
    delete process.env.QUICKBOOKS_PUSH;
    await expect(read()).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_leads" } });
    state.db.quickbooks_links = [];
    lock.resetAccountingLeadCache();
    expect((await read()).charges.map((c) => c.id).sort()).toEqual([APP, COPIED].sort());
    for (const c of fake.calls) expect(JSON.stringify(c)).not.toMatch(/push_from|push_state|offline_recorder|payment_setup|qbo_id|"confirming"/);
  });
});
