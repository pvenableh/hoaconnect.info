/**
 * Package 4.12 (a): two identical credit or refund asks at once open ONE
 * approval and tell the approvers once (`money_approvals.client_key` is
 * unique; the fake Directus refuses a second copy as Postgres does). The
 * paid-ahead batch's race is in money-paid-ahead-route.test.ts.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const U = { pat: uuid(301), sam: uuid(302) };
const M = { pat: uuid(311), sam: uuid(312), bob: uuid(313) };
const TX = uuid(501);
const CHARGE = uuid(601);
const FUND = uuid(701);

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, is_demo: false, allocation_order: "due_date_then_type" } : o)),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.pat, organization: ORG, user: U.pat, first_name: "Pat", last_name: "Park", status: "active" },
      { id: M.sam, organization: ORG, user: U.sam, first_name: "Sam", last_name: "Lee", status: "active" },
      { id: M.bob, organization: ORG, user: null, first_name: "Bob", last_name: "Owner", status: "active" },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(321), hoa_member: M.pat, title: "president", status: "published", term_start: "2026-01-01", term_end: null },
      { id: uuid(322), hoa_member: M.sam, title: "secretary", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    finance_funds: [{ id: FUND, organization: ORG, name: "Operating", kind: "operating", status: "active" }],
    payment_requests: [{ id: CHARGE, organization: ORG, member: M.bob, title: "Dues", request_type: "monthly_dues", amount: "100.00", amount_paid: "100.00", amount_remaining: "0.00", status: "paid", due_date: "2026-11-01", fund: FUND }],
    payment_transactions: [{
      id: TX, organization: ORG, member: M.bob, status: "succeeded", method: "online", amount: "100.00", net_amount: "100.00", stripe_charge_id: "ch_test_1", stripe_payment_method: "card", last4: "4242",
      convenience_fee: "0.00", fee_refunded: "0.00", disputed: false, stripe_payment_intent_id: "pi_test_1", received_on: "2026-11-20",
      date_created: "2026-11-20T12:00:00Z", livemode: false,
    }],
    payment_allocations: [{ id: uuid(901), organization: ORG, transaction: TX, payment_request: CHARGE, fund: FUND, member: M.bob, kind: "payment", amount: "100.00", date: "2026-11-20" }],
    money_approvals: [],
    money_approval_decisions: [],
    quickbooks_links: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};

beforeAll(async () => {
  stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("isDemoOrg", async () => false);
  const addons = await import("#core/server/utils/addons");
  vi.stubGlobal("orgGateSpecs", addons.orgGateSpecs);
  vi.stubGlobal("rememberOrgGate", () => null);
  h.credit = (await import("#core/server/api/org/money/credits/index.post")).default;
  h.refund = (await import("#core/server/api/org/money/refunds/index.post")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  cap.notices.length = 0;
});

describe("two identical asks at once (4.12)", () => {
  it("a credit opens one approval, told once", async () => {
    const body = { orgId: ORG, memberId: M.bob, amount: 25, reason: "Goodwill", clientKey: "credit-race-key" };
    const [a, b] = await Promise.all([h.credit!(ev({ body })), h.credit!(ev({ body }))]);
    expect(a.approval.id).toBe(b.approval.id);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(state.db.money_approvals).toHaveLength(1);
    expect(state.db.money_approvals![0]).toMatchObject({ kind: "credit", client_key: `credit:${ORG}:credit-race-key` });
    expect(cap.notices).toHaveLength(1);
  });

  it("a refund opens one approval, told once", async () => {
    const body = { orgId: ORG, transactionId: TX, lines: [{ chargeId: CHARGE, cents: 10_000 }], feeCents: 0, reason: "Paid twice", clientKey: "refund-race-key" };
    const [a, b] = await Promise.all([h.refund!(ev({ body })), h.refund!(ev({ body }))]);
    expect(a.approval.id).toBe(b.approval.id);
    expect(state.db.money_approvals).toHaveLength(1);
    expect(state.db.money_approvals![0]).toMatchObject({ kind: "refund", client_key: `refund:${ORG}:refund-race-key` });
    expect(cap.notices).toHaveLength(1);
  });

  it("two different asks still open two", async () => {
    const body = { orgId: ORG, memberId: M.bob, amount: 25, reason: "Goodwill" };
    await Promise.all([h.credit!(ev({ body: { ...body, clientKey: "credit-one-key" } })), h.credit!(ev({ body: { ...body, clientKey: "credit-two-key" } }))]);
    expect(state.db.money_approvals).toHaveLength(2);
  });
});
