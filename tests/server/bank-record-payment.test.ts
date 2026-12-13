/**
 * POST /api/org/bank/transactions/:id/record-payment (docs/spec-payments-desk.md
 * §7.1): books as payments/record does, makes a closed one-payment deposit,
 * matches the row; a replay answers as the first.
 *
 * ORG: Ada is an admin, Bill a manager with `billing`, Max one without, Bob an
 * owner of Unit 4B.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const U = { max: uuid(304), bill: uuid(305) };
const M = { max: uuid(314), bill: uuid(315) };
const WHO = {
  admin: PERSONAS.admin,
  max: { userId: U.max, memberId: M.max } as Who,
  bill: { userId: U.bill, memberId: M.bill, grants: { billing: true } } as Who,
  bob: PERSONAS.owner,
};
const UNIT = uuid(901);
const MARCH = uuid(801);

function db(): Db {
  const base = seed();
  const tx = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, account: "chk", date: "2026-12-01", amount: "300.00", name: "CHECK 1042", merchant: null, pending: false, removed_at: null,
    match_kind: "none", deposit: null, payout: null, unit: UNIT, ...extra,
  });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, allocation_order: "due_date_then_type", is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" } } : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.max, organization: ORG, user: U.max, first_name: "Max", last_name: "Manager", status: "active", role: ROLE.pm, manager_permissions: { projects: true } },
      { id: M.bill, organization: ORG, user: U.bill, first_name: "Bill", last_name: "Ing", status: "active", role: ROLE.pm, manager_permissions: { billing: true } },
    ],
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating" }],
    bank_accounts: [{ id: "chk", organization: ORG, name: "Operating checking", mask: "1234", status: "active", receives_payments: true }],
    bank_transactions: [tx("dep", {}), tx("nounit", { unit: null }), tx("out", { amount: "-300.00" })],
    payment_requests: [
      { id: MARCH, organization: ORG, member: ID.memberBob, unit: UNIT, title: "March dues", request_type: "monthly_dues", status: "active", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-03-01", fund: null },
    ],
    hoa_member_units: [{ id: uuid(921), member_id: ID.memberBob, unit_id: UNIT, start_date: "2026-01-01", end_date: null, member_type: "owner", status: "published" }],
    payment_deposits: [],
    payment_transactions: [],
    payment_allocations: [],
    money_approvals: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
let handler: (e: any) => Promise<any>;
let undo: (e: any) => Promise<any>;

const row = (id: string) => state.db.bank_transactions!.find((r) => r.id === id)!;
const call = (id: string, over: Record<string, unknown> = {}) =>
  handler(ev({ params: { id }, body: { orgId: ORG, clientKey: crypto.randomUUID(), memberId: ID.memberBob, method: "check", reference: "1042", ...over } }));
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const reason = (p: Promise<any>) => p.then(() => null, (e) => e.data?.reason ?? null);

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("notifyPaymentReceived", async () => true);
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, key: string) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && featureOn(org.modules, key)) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404 });
  });
  handler = (await import("#core/server/api/org/bank/transactions/[id]/record-payment.post")).default;
  undo = (await import("#core/server/api/org/bank/matches/deposit.delete")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  fake.reset();
  cap.ledger.length = 0;
  vi.stubEnv("RECEIVABLES_FIELDS", "1");
});
afterEach(() => vi.unstubAllEnvs());

describe("record-payment from a bank row", () => {
  it("books the payment like payments/record, closes a one-payment deposit and matches the row", async () => {
    const res = await call("dep");
    const [tx] = state.db.payment_transactions!;
    expect(tx).toMatchObject({ member: ID.memberBob, amount: 300, method: "check", reference: "1042", received_on: "2026-12-01", deposit: res.depositId, unit: UNIT });
    expect(state.db.payment_allocations!.map((a) => [a.payment_request, Number(a.amount), a.kind])).toEqual([[MARCH, 300, "payment"]]);
    expect(state.db.payment_deposits).toEqual([expect.objectContaining({ id: res.depositId, status: "closed", bank_account: "chk", bank_total: 300, deposit_date: "2026-12-01" })]);
    expect(row("dep")).toMatchObject({ match_kind: "deposit", deposit: res.depositId });
    expect(cap.ledger.map((e) => e.event_type)).toEqual(["payment_recorded", "deposit_matched"]);
  });

  it("two people recording the row at once make one payment (4.12)", async () => {
    const results = await Promise.allSettled([call("dep"), call("dep")]);
    expect(state.db.payment_transactions).toHaveLength(1);
    expect(state.db.payment_transactions![0]!.dedupe_key).toBe("bank_row:dep:1");
    expect(state.db.payment_deposits).toHaveLength(1);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason.data?.reason).toBe("already_recorded");
  });

  it("answers a replay of the key as the first, booking nothing more", async () => {
    const key = crypto.randomUUID();
    const first = await call("dep", { clientKey: key });
    const again = await call("dep", { clientKey: key });
    expect(again).toMatchObject({ replayed: true, transactionId: first.transactionId, matched: false });
    expect(state.db.payment_transactions).toHaveLength(1);
    expect(state.db.payment_deposits).toHaveLength(1);
  });

  it("finishes the deposit and the match a first request left undone", async () => {
    const key = crypto.randomUUID();
    await call("dep", { clientKey: key });
    Object.assign(row("dep"), { match_kind: "none", deposit: null });
    state.db.payment_deposits![0]!.status = "open";
    const again = await call("dep", { clientKey: key });
    expect(again).toMatchObject({ replayed: true, matched: true });
    expect(state.db.payment_deposits![0]!.status).toBe("closed");
    expect(row("dep").match_kind).toBe("deposit");
  });

  it("will not record one row twice after Undo Match", async () => {
    await call("dep");
    await undo(ev({ query: { orgId: ORG, transactionId: "dep" } }));
    expect(row("dep").match_kind).toBe("none");
    expect(await reason(call("dep"))).toBe("already_recorded");
    expect(state.db.payment_transactions).toHaveLength(1);
  });

  it("refuses a row with no confirmed unit, and money going out", async () => {
    expect(await reason(call("nounit"))).toBe("unit_not_confirmed");
    expect(await reason(call("out"))).toBe("not_an_inflow");
    expect(state.db.payment_deposits).toHaveLength(0);
  });

  it("makes no deposit when the split is refused", async () => {
    expect(await status(call("dep", { lines: [{ chargeId: MARCH, amount: 999 }] }))).toBe(400);
    expect(state.db.payment_deposits).toHaveLength(0);
  });

  it("is for a billing manager, not a manager without billing or an owner", async () => {
    state.who = WHO.max;
    expect(await status(call("dep"))).toBe(403);
    state.who = WHO.bob;
    expect(await status(call("dep"))).toBe(403);
    state.who = WHO.bill;
    expect(await status(call("dep"))).toBe(200);
  });
});
