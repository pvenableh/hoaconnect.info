/**
 * Money nobody can name (docs/spec-payments-desk.md §18.1, D-39; package 4.8):
 * POST /api/org/payments/record with `unidentified: true`, then
 * POST /api/org/payments/:id/assign.
 *
 * ORG: Ada is an admin, Ann the treasurer, Max a manager without `billing`,
 * Bill a manager with it. Bob and Ann's household each owe something.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";
import { booksRowsFrom, checkBooks } from "#core/shared/money/books-check";
import { needsNameOf } from "#core/server/utils/unidentified-read";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const U = { max: uuid(304), bill: uuid(305) };
const M = { max: uuid(314), bill: uuid(315) };
const WHO = {
  admin: PERSONAS.admin,
  ann: PERSONAS.board,
  max: { userId: U.max, memberId: M.max } as Who,
  bill: { userId: U.bill, memberId: M.bill } as Who,
  bob: PERSONAS.owner,
};
const C = { march: uuid(801), april: uuid(802), anns: uuid(807) };

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, allocation_order: "due_date_then_type", modules: { board: true, finance_level: "track" } } : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.max, organization: ORG, user: U.max, first_name: "Max", last_name: "Manager", status: "active", role: ROLE.pm, manager_permissions: { projects: true } },
      { id: M.bill, organization: ORG, user: U.bill, first_name: "Bill", last_name: "Ing", status: "active", role: ROLE.pm, manager_permissions: { billing: true } },
    ],
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating" }],
    payment_requests: [
      { id: C.march, organization: ORG, member: ID.memberBob, title: "March dues", request_type: "monthly_dues", status: "overdue", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-03-01", fund: null },
      { id: C.april, organization: ORG, member: ID.memberBob, title: "April dues", request_type: "monthly_dues", status: "active", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-04-01", fund: null },
      { id: C.anns, organization: ORG, member: ID.memberAnn, title: "Ann's dues", request_type: "monthly_dues", status: "active", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-03-01", fund: null },
    ],
    payment_deposits: [],
    payment_transactions: [],
    payment_allocations: [],
    money_approvals: [],
    quickbooks_links: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
let record: (e: any) => Promise<any>;
let assign: (e: any) => Promise<any>;
let notified: any[];

const txs = () => state.db.payment_transactions!;
const allocs = () => state.db.payment_allocations!;
const charge = (id: string) => state.db.payment_requests!.find((c) => c.id === id)!;
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const failure = (p: Promise<any>) => p.then(() => null, (e) => e);

const unnamed = (over: Record<string, unknown> = {}) =>
  record(ev({ body: { orgId: ORG, unidentified: true, amount: 400, method: "check", reference: "1042", receivedOn: "2026-11-14", clientKey: crypto.randomUUID(), ...over } }));
const name = (id: string, over: Record<string, unknown> = {}) =>
  assign(ev({ params: { id }, body: { orgId: ORG, memberId: ID.memberBob, clientKey: crypto.randomUUID(), ...over } }));

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("notifyPaymentReceived", async (_d: unknown, input: any) => {
    notified.push(input);
    return true;
  });
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, key: string) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && featureOn(org.modules, key)) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404 });
  });
  record = (await import("#core/server/api/org/payments/record.post")).default;
  assign = (await import("#core/server/api/org/payments/[id]/assign.post")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  fake.reset();
  cap.ledger.length = 0;
  notified = [];
  vi.stubEnv("RECEIVABLES_FIELDS", "1");
});
afterEach(() => vi.unstubAllEnvs());

describe("an unnamed check", () => {
  it("is recorded with no household and no allocations; no charge moves", async () => {
    const out = await unnamed();
    expect(out).toMatchObject({ recordedPayment: true, unidentified: true, allocations: [], credit: 0 });
    expect(txs()).toEqual([expect.objectContaining({ member: null, unit: null, unidentified: true, amount: 400, status: "succeeded", method: "check", reference: "1042", received_on: "2026-11-14" })]);
    expect(allocs()).toHaveLength(0);
    expect(charge(C.march)).toMatchObject({ amount_paid: 0, status: "overdue" });
    expect(cap.ledger.map((e) => e.event_type)).toEqual(["payment_recorded"]);
    expect(notified).toEqual([]);
  });

  it("answers a replay of the key as the first, and refuses the key for another amount", async () => {
    const clientKey = crypto.randomUUID();
    const first = await unnamed({ clientKey });
    expect(await unnamed({ clientKey })).toMatchObject({ replayed: true, transactionId: first.transactionId });
    expect(await status(unnamed({ clientKey, amount: 401 }))).toBe(409);
    expect(txs()).toHaveLength(1);
  });

  it("takes no household, home or lines", async () => {
    expect(await status(unnamed({ memberId: ID.memberBob }))).toBe(400);
    expect(await status(unnamed({ lines: [{ chargeId: C.march, amount: 100 }] }))).toBe(400);
    expect(txs()).toHaveLength(0);
  });
});

describe("an unnamed check that bounces (4.9c)", () => {
  const books = () =>
    checkBooks(
      booksRowsFrom({
        org: state.db.hoa_organizations!.filter((o) => o.id === ORG),
        charges: state.db.payment_requests!,
        transactions: txs(),
        allocations: allocs(),
        funds: state.db.finance_funds!,
      }),
      { mode: "test", now: new Date("2026-11-20T12:00:00Z") },
    ).rules.filter((r) => !r.ok);
  const bounce = async (id: string, over: Record<string, unknown> = {}) => {
    const reverse = (await import("#core/server/api/org/payments/[id]/reverse.post")).default;
    return reverse(ev({ params: { id }, body: { orgId: ORG, amount: 400, reason: "returned", clientKey: crypto.randomUUID(), ...over } }));
  };

  it("goes back without being named: no lines, no household, out of Needs a name", async () => {
    const { transactionId } = await unnamed();
    const out = await bounce(transactionId);
    expect(out).toMatchObject({ reversed: true, replayed: false, amount: 400, net: 0, status: "refunded" });
    expect(txs()).toEqual([expect.objectContaining({ status: "refunded", net_amount: 0, unidentified: true, member: null })]);
    expect(txs()[0]!.metadata).toMatchObject({ reversed_reason: "returned" });
    expect(allocs()).toHaveLength(0);
    expect(charge(C.march)).toMatchObject({ amount_paid: 0, status: "overdue" });
    expect(cap.ledger.at(-1)).toMatchObject({ event_type: "payment_refunded", payload: { member_id: null, member_name: null, unidentified: true, amount: 400 } });
    expect(cap.ledger.at(-1)!.summary).toContain("someone not named yet was returned");
    expect(needsNameOf(txs().filter((t) => t.unidentified === true && t.status === "succeeded"))).toBeNull();
    expect(books()).toEqual([]);
    // Nothing is left to name.
    expect(await status(name(transactionId))).toBe(409);
  });

  it("answers a replay as the first, and refuses a second reversal", async () => {
    const { transactionId } = await unnamed();
    const clientKey = crypto.randomUUID();
    await bounce(transactionId, { clientKey });
    const entries = cap.ledger.length;
    expect(await bounce(transactionId, { clientKey })).toMatchObject({ replayed: true, net: 0 });
    expect(cap.ledger).toHaveLength(entries);
    expect(await status(bounce(transactionId))).toBe(409);
  });

  it("goes back whole, to an admin only", async () => {
    const { transactionId } = await unnamed();
    expect(await status(bounce(transactionId, { amount: 100 }))).toBe(409);
    expect(await status(bounce(transactionId, { lines: [{ chargeId: C.march, amount: 400 }] }))).toBe(400);
    state.who = WHO.bill;
    expect(await status(bounce(transactionId))).toBe(403);
    expect(txs()[0]).toMatchObject({ status: "succeeded" });
  });
});

describe("assign", () => {
  it("books the apply order dated the day it was received, names the row and settles the charges", async () => {
    const { transactionId } = await unnamed();
    await name(transactionId);
    expect(allocs().map((a) => [a.payment_request, a.kind, Number(a.amount), a.date, a.member])).toEqual([
      [C.march, "payment", 300, "2026-11-14", ID.memberBob],
      [C.april, "payment", 100, "2026-11-14", ID.memberBob],
    ]);
    expect(allocs()[0]!.dedupe_key).toBe(`assign:${transactionId}`);
    expect(charge(C.march)).toMatchObject({ status: "paid", amount_remaining: 0 });
    expect(charge(C.april)).toMatchObject({ status: "partially_paid", amount_remaining: 200 });
    expect(txs()[0]).toMatchObject({ member: ID.memberBob, unidentified: false, amount: 400, received_on: "2026-11-14" });
    expect(txs()[0]!.assigned_at).toBeTruthy();
    expect(txs()[0]!.assigned_by).toBe(WHO.admin.userId);
    expect(cap.ledger.map((e) => e.event_type)).toEqual(["payment_recorded", "payment_recorded"]);
    expect(notified).toHaveLength(1);
  });

  it("books the recorder's lines, the rest as credit", async () => {
    const { transactionId } = await unnamed();
    await name(transactionId, { lines: [{ chargeId: C.april, amount: 300 }] });
    expect(allocs().map((a) => [a.payment_request, a.kind, Number(a.amount)])).toEqual([
      [C.april, "payment", 300],
      [null, "credit", 100],
    ]);
    expect(charge(C.march).amount_paid).toBe(0);
  });

  it("refuses another household's charge and leaves the payment unnamed", async () => {
    const { transactionId } = await unnamed();
    expect(await status(name(transactionId, { lines: [{ chargeId: C.anns, amount: 300 }] }))).toBe(404);
    expect(txs()[0]!.unidentified).toBe(true);
    expect(allocs()).toHaveLength(0);
  });

  it("answers a replay as the first; a second assignment is 409 and books nothing", async () => {
    const { transactionId } = await unnamed();
    const clientKey = crypto.randomUUID();
    await name(transactionId, { clientKey });
    expect(await name(transactionId, { clientKey })).toMatchObject({ replayed: true });
    const err = await failure(name(transactionId, { memberId: ID.memberAnn }));
    expect(err.statusCode).toBe(409);
    expect(err.statusMessage).toContain("assigned this payment to");
    expect(allocs()).toHaveLength(2);
  });

  it("finishes a run that wrote the lines and stopped, for that household only", async () => {
    const { transactionId } = await unnamed();
    state.db.payment_allocations!.push({ id: uuid(990), organization: ORG, transaction: transactionId, member: ID.memberBob, payment_request: C.march, fund: "f-op", kind: "payment", amount: 300, date: "2026-11-14" });
    state.db.payment_allocations!.push({ id: uuid(993), organization: ORG, transaction: transactionId, member: ID.memberBob, payment_request: null, fund: "f-op", kind: "credit", amount: 100, date: "2026-11-14" });
    expect(await status(name(transactionId, { memberId: ID.memberAnn }))).toBe(409);
    await name(transactionId);
    expect(txs()[0]).toMatchObject({ member: ID.memberBob, unidentified: false });
    expect(allocs()).toHaveLength(2);
    expect(charge(C.march)).toMatchObject({ status: "paid", amount_remaining: 0 });
  });

  it("is for those who may record: admin, the treasurer, a billing manager; not a manager without billing or an owner", async () => {
    const { transactionId } = await unnamed();
    for (const who of [WHO.max, WHO.bob]) {
      state.who = who;
      expect(await status(name(transactionId))).toBe(403);
      expect(await status(unnamed())).toBe(403);
    }
    expect(txs()).toHaveLength(1);
    for (const who of [WHO.ann, WHO.bill]) {
      state.who = WHO.admin;
      const next = await unnamed();
      state.who = who;
      expect(await status(name(next.transactionId))).toBe(200);
    }
  });

  it("is refused while QuickBooks leads", async () => {
    const { transactionId } = await unnamed();
    state.db.quickbooks_links!.push({ id: uuid(991), organization: ORG, mode: "quickbooks_leads", status: "active" });
    expect(await status(name(transactionId))).toBe(409);
    expect(await status(unnamed())).toBe(409);
    expect(allocs()).toHaveLength(0);
    expect(txs()).toHaveLength(1);
  });

  it("is a 404 for a payment that is not this community's", async () => {
    expect(await status(name(uuid(992)))).toBe(404);
  });
});

describe("interest up to the day received, on Assign (spec-payments-desk §19.3)", () => {
  beforeEach(() => {
    Object.assign(state.db.hoa_organizations!.find((o) => o.id === ORG)!, {
      allocation_order: "interest_first",
      payment_grace_period_days: 0,
      interest_enabled: true,
      interest_rate: 18,
      interest_rate_history: [{ from: "2026-01-01", rate: 18 }],
    });
    state.db.opening_adjustments = [];
    // One $300 charge due Nov 1, so the days are plain.
    state.db.payment_requests = [
      { id: C.march, organization: ORG, member: ID.memberBob, unit: null, title: "November dues", request_type: "monthly_dues", status: "overdue", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-11-01", source: "schedule", metadata: null, fund: null },
    ];
  });
  const interest = () => state.db.payment_requests!.filter((c) => c.request_type === "interest");

  it("with no lines, posts the interest to the received date first and pays it before the dues", async () => {
    const check = await unnamed({ amount: 100 });
    expect(interest()).toHaveLength(0);
    await name(check.transactionId);
    // 13 days of 18% on $300, to Nov 14, the day the check was received.
    expect(interest().map((c) => [c.period_start, c.period_end, c.amount])).toEqual([["2026-11-02", "2026-11-14", 1.92]]);
    expect(allocs().map((a) => [a.payment_request, a.amount])).toEqual([
      [interest()[0]!.id, 1.92],
      [C.march, 98.08],
    ]);
  });

  it("books the sheet's line for interest not posted yet, once", async () => {
    const check = await unnamed({ amount: 100 });
    const clientKey = crypto.randomUUID();
    const lines = [{ chargeId: `interest:${C.march}:to:2026-11-14`, amount: 1.92 }, { chargeId: C.march, amount: 98.08 }];
    await name(check.transactionId, { clientKey, lines });
    expect(allocs().map((a) => [a.payment_request, a.amount])).toEqual([
      [interest()[0]!.id, 1.92],
      [C.march, 98.08],
    ]);
    await expect(name(check.transactionId, { clientKey, lines })).resolves.toMatchObject({ replayed: true });
    expect(interest()).toHaveLength(1);
  });

  it("refuses a line for interest not owed on that day, and books nothing", async () => {
    const check = await unnamed({ amount: 100 });
    expect(await status(name(check.transactionId, { lines: [{ chargeId: `interest:${C.march}:to:2026-11-30`, amount: 1 }] }))).toBe(409);
    expect(allocs()).toHaveLength(0);
    expect(txs()[0]).toMatchObject({ unidentified: true, member: null });
  });
});

describe("assigning money received before interest already posted (4.9c)", () => {
  const LINE = uuid(880);
  it("takes back the days after the day received, once", async () => {
    Object.assign(state.db.hoa_organizations!.find((o) => o.id === ORG)!, {
      allocation_order: "interest_first",
      payment_grace_period_days: 0,
      interest_enabled: true,
      interest_rate: 18,
      interest_rate_history: [{ from: "2026-01-01", rate: 18 }],
    });
    state.db.opening_adjustments = [];
    state.db.payment_requests = [
      { id: C.march, organization: ORG, member: ID.memberBob, unit: null, title: "November dues", request_type: "monthly_dues", status: "overdue", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-11-01", source: "schedule", metadata: null, fund: null },
      { id: LINE, organization: ORG, member: ID.memberBob, unit: null, title: "Interest on November dues, Nov 2–15", request_type: "interest", status: "active", amount: 2.07, amount_paid: 0, amount_remaining: 2.07, due_date: "2026-11-15", source: "interest", source_id: C.march, period_start: "2026-11-02", period_end: "2026-11-15", date_created: "2026-11-15T00:00:00Z", metadata: null, fund: null },
    ];
    const check = await unnamed({ amount: 300.59, receivedOn: "2026-11-05" });
    const clientKey = crypto.randomUUID();
    await expect(name(check.transactionId, { clientKey })).resolves.toMatchObject({ interestBack: 1.48 });
    await name(check.transactionId, { clientKey });
    expect(txs().filter((t) => t.method === "credit_memo").map((t) => t.amount)).toEqual([1.48]);
    expect([charge(C.march), charge(LINE)].map((c) => c.amount_remaining)).toEqual([0, 0]);
  });
});
