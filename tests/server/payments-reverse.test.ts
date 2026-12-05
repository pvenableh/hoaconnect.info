/**
 * POST /api/org/payments/[id]/reverse (docs/spec-receivables.md §4, build
 * step 6): an admin takes back an offline payment — a returned cheque, a
 * refund, an entry in error — credit first and newest due first, or by the
 * charges they pick. The charges move back by the same lines, the
 * transaction's allocations always sum to its net, and a replayed key
 * reverses once. Stripe payments are never touched.
 *
 * Payments are booked through the record route first, as the sheet books them.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";
import { cents } from "#core/shared/money/charge-corrections";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const U = { dee: uuid(303), bill: uuid(305) };
const M = { dee: uuid(313), bill: uuid(315) };
const WHO = {
  admin: PERSONAS.admin,
  ann: PERSONAS.board,
  dee: { userId: U.dee, memberId: M.dee, office: "director" } as Who,
  bill: { userId: U.bill, memberId: M.bill } as Who,
  bob: PERSONAS.owner,
  nobody: PERSONAS.nobody,
};

const C = { march: uuid(801), april: uuid(802), roof: uuid(803) };
const STRIPE_TX = uuid(901);

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, allocation_order: "due_date_then_type" } : o)),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.dee, organization: ORG, user: U.dee, first_name: "Dee", last_name: "Diaz", status: "active" },
      { id: M.bill, organization: ORG, user: U.bill, first_name: "Bill", last_name: "Ing", status: "active", role: ROLE.pm, manager_permissions: { billing: true } },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(323), hoa_member: M.dee, title: "director", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    finance_funds: [
      { id: "f-op", organization: ORG, kind: "operating", name: "Operating" },
      { id: "f-roof", organization: ORG, kind: "reserve", name: "Roof Reserve" },
    ],
    payment_requests: [
      { id: C.march, organization: ORG, member: ID.memberBob, title: "March dues", request_type: "monthly_dues", status: "overdue", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-03-01", fund: null },
      { id: C.april, organization: ORG, member: ID.memberBob, title: "April dues", request_type: "monthly_dues", status: "active", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-04-01", fund: null },
      { id: C.roof, organization: ORG, member: ID.memberBob, title: "Roof assessment", request_type: "assessment", status: "active", amount: 500, amount_paid: 0, amount_remaining: 500, due_date: "2026-03-01", fund: "f-roof" },
    ],
    payment_deposits: [],
    payment_transactions: [
      // A card payment through Stripe, with its allocation.
      { id: STRIPE_TX, organization: ORG, member: ID.memberBob, amount: 50, status: "succeeded", stripe_payment_intent_id: "pi_123", stripe_charge_id: "ch_123", stripe_payment_method: "card", payment_request: C.april },
    ],
    payment_allocations: [],
    money_approvals: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
let recordHandler: (e: any) => Promise<any>;
let reverseHandler: (e: any) => Promise<any>;

const as = (who: Who) => (state.who = who);
const charge = (id: string) => state.db.payment_requests!.find((c) => c.id === id)!;
const tx = (id: string) => state.db.payment_transactions!.find((t) => t.id === id)!;
const allocsOf = (id: string) => (state.db.payment_allocations ?? []).filter((a) => a.transaction === id);
const sumOf = (id: string) => allocsOf(id).reduce((s, a) => s + cents(a.amount), 0);
const refunded = () => cap.ledger.filter((e) => e.event_type === "payment_refunded");

/** Book a payment as the sheet does, as an admin; returns its transaction id. */
async function record(over: Record<string, unknown> = {}): Promise<string> {
  const who = state.who;
  as(WHO.admin);
  const out = await recordHandler(ev({
    body: { orgId: ORG, memberId: ID.memberBob, amount: 900, method: "check", reference: "1042", receivedOn: "2026-11-14", clientKey: crypto.randomUUID(), ...over },
  }));
  as(who);
  return out.transactionId;
}

const reverse = (id: string, over: Record<string, unknown> = {}) =>
  reverseHandler(ev({ params: { id }, body: { orgId: ORG, amount: 900, reason: "returned", clientKey: crypto.randomUUID(), ...over } }));
const fail = async (id: string, over: Record<string, unknown> = {}) => (await reverse(id, over).catch((e: unknown) => e)) as any;

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("notifyPaymentReceived", async () => true);
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, key: string) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && featureOn(org.modules, key)) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404, data: { reason: "module_off", module: key } });
  });
  recordHandler = (await import("#core/server/api/org/payments/record.post")).default;
  reverseHandler = (await import("#core/server/api/org/payments/[id]/reverse.post")).default;
});

beforeEach(() => {
  state.db = db();
  as(WHO.admin);
  fake.reset();
  cap.ledger.length = 0;
  vi.stubEnv("RECEIVABLES_FIELDS", "0");
});

afterEach(() => vi.unstubAllEnvs());

describe("a returned cheque", () => {
  it("reopens its charges by the same lines, and the allocations sum to the net", async () => {
    // $900: March and the roof (due Mar 1), then $100 of April.
    const id = await record();
    const paid = allocsOf(id).map((a) => [a.payment_request, a.fund, a.amount]);
    expect(charge(C.march)).toMatchObject({ status: "paid", amount_paid: 300 });
    expect(charge(C.roof)).toMatchObject({ status: "paid", amount_paid: 500 });

    const out = await reverse(id);
    expect(out).toMatchObject({ reversed: true, replayed: false, amount: 900, net: 0, status: "refunded", credit: 0 });

    // One refund row per payment row, same charge, same fund, the opposite amount.
    const back = allocsOf(id).filter((a) => a.kind === "refund").map((a) => [a.payment_request, a.fund, -a.amount]);
    expect(back.sort()).toEqual([...paid].sort());
    for (const a of allocsOf(id).filter((r) => r.kind === "refund")) expect(a.refund_ref).toMatch(new RegExp(`^offline:${id}:[0-9a-f-]{36}$`));

    expect(charge(C.march)).toMatchObject({ status: "overdue", amount_paid: 0, amount_remaining: 300, paid_at: null });
    expect(charge(C.roof)).toMatchObject({ amount_paid: 0, amount_remaining: 500 });
    expect(charge(C.april)).toMatchObject({ amount_paid: 0, amount_remaining: 300 });
    expect(charge(C.roof).status).not.toBe("paid");

    expect(sumOf(id)).toBe(0);
    expect(tx(id)).toMatchObject({ status: "refunded", net_amount: 0 });
  });

  it("writes payment_refunded: board-only, the reason, the lines by fund", async () => {
    const id = await record();
    await reverse(id);
    const [entry] = refunded();
    expect(entry).toMatchObject({ visibility: "board", actor_user: WHO.admin.userId });
    expect(entry!.summary).toMatch(/^Payment from Bob Diaz .*was returned: \$900\.00 reversed, the payment in full\.$/);
    expect(entry!.payload).toMatchObject({ source: "manual", reason: "returned", amount: 900, fully_refunded: true, transaction_id: id, credit: 0 });
    expect([...entry!.payload.allocations].sort((a: any, b: any) => a.fund.localeCompare(b.fund))).toEqual([
      { fund: "f-op", amount: 400 },
      { fund: "f-roof", amount: 500 },
    ]);
  });

  it("with the schema applied, the sentence names the cheque", async () => {
    vi.stubEnv("RECEIVABLES_FIELDS", "1");
    const id = await record();
    await reverse(id);
    expect(refunded()[0]!.summary).toMatch(/^Check 1042 from Bob Diaz/);
    expect(refunded()[0]!.payload).toMatchObject({ method: "check", reference: "1042", received_on: "2026-11-14" });
  });
});

describe("part of a payment", () => {
  it("default order: credit first, then newest due first; the transaction stays succeeded at its net", async () => {
    // $350 on March, $50 credit.
    const id = await record({ amount: 350, lines: [{ chargeId: C.march, amount: 300 }] });
    const out = await reverse(id, { amount: 100, reason: "refund" });
    expect(out).toMatchObject({ net: 250, status: "succeeded", credit: 50, allocations: [{ fund: "f-op", amount: 50 }] });
    expect(charge(C.march)).toMatchObject({ amount_paid: 250, status: "partially_paid" });
    expect(sumOf(id)).toBe(25000);
    expect(tx(id)).toMatchObject({ status: "succeeded", net_amount: 250 });

    // The rest, under a second key: nothing left, refunded.
    await reverse(id, { amount: 250 });
    expect(sumOf(id)).toBe(0);
    expect(tx(id)).toMatchObject({ status: "refunded", net_amount: 0 });
    expect(charge(C.march)).toMatchObject({ amount_paid: 0 });
    expect(refunded().map((e) => e.payload.fully_refunded)).toEqual([false, true]);
  });

  it("picked lines: the charges the admin names, the rest off held credit", async () => {
    const id = await record({ amount: 850, lines: [{ chargeId: C.march, amount: 300 }, { chargeId: C.roof, amount: 500 }] });
    await reverse(id, { amount: 250, lines: [{ chargeId: C.march, amount: 200 }] });
    expect(charge(C.march)).toMatchObject({ amount_paid: 100 });
    expect(charge(C.roof)).toMatchObject({ amount_paid: 500, status: "paid" });
    expect(allocsOf(id).filter((a) => a.kind === "refund").map((a) => [a.payment_request, a.amount])).toEqual([
      [null, -50],
      [C.march, -200],
    ]);
    expect(sumOf(id)).toBe(60000);
    expect(tx(id).net_amount).toBe(600);
  });

  it("refuses picks this payment cannot give back: 400, nothing written", async () => {
    const id = await record({ amount: 300, lines: [{ chargeId: C.march, amount: 300 }] });
    for (const lines of [
      [{ chargeId: C.april, amount: 10 }],
      [{ chargeId: C.march, amount: 301 }],
      [{ chargeId: C.march, amount: 100 }, { chargeId: C.march, amount: 100 }],
      [{ chargeId: C.march, amount: 0 }],
      [{ chargeId: C.march, amount: 100 }], // $200 left over, and no credit to take it from
    ]) {
      expect((await fail(id, { amount: 300, lines }))?.statusCode, JSON.stringify(lines)).toBe(400);
    }
    expect(allocsOf(id).filter((a) => a.kind === "refund")).toHaveLength(0);
  });

  it("refuses more than is left (409), and anything once reversed in full", async () => {
    const id = await record({ amount: 300 });
    expect((await fail(id, { amount: 300.01 }))?.statusCode).toBe(409);
    await reverse(id, { amount: 300 });
    expect((await fail(id, { amount: 1 }))?.statusCode).toBe(409);
    expect(refunded()).toHaveLength(1);
  });

  it("400 for a bad amount, reason or key", async () => {
    const id = await record({ amount: 300 });
    for (const over of [{ amount: 0 }, { amount: "1.005" }, { reason: "oops" }, { reason: undefined }, { clientKey: "nope" }, { lines: "x" }]) {
      expect((await fail(id, over))?.statusCode, JSON.stringify(over)).toBe(400);
    }
  });
});

describe("a replayed key", () => {
  it("reverses once and answers with the first reversal", async () => {
    const id = await record();
    const clientKey = crypto.randomUUID();
    const first = await reverse(id, { clientKey });
    const again = await reverse(id, { clientKey });
    expect(again).toMatchObject({ replayed: true, amount: 900, net: 0, status: "refunded", allocations: first.allocations });
    expect(allocsOf(id).filter((a) => a.kind === "refund")).toHaveLength(allocsOf(id).filter((a) => a.kind === "payment").length);
    expect(sumOf(id)).toBe(0);
    expect(charge(C.march).amount_paid).toBe(0);
    expect(refunded()).toHaveLength(1);
  });

  it("finishes a reversal that stopped before the net was written, without moving a charge twice", async () => {
    const id = await record({ amount: 300, lines: [{ chargeId: C.march, amount: 300 }] });
    const clientKey = crypto.randomUUID();
    await reverse(id, { clientKey, amount: 100 });
    // As if the first run had stopped after the rows and charges.
    delete tx(id).net_amount;
    tx(id).status = "succeeded";
    cap.ledger.length = 0;
    const again = await reverse(id, { clientKey, amount: 100 });
    expect(again).toMatchObject({ replayed: true, net: 200 });
    expect(charge(C.march).amount_paid).toBe(200);
    expect(tx(id).net_amount).toBe(200);
    expect(refunded()).toHaveLength(1);
  });

  it("a key reused for a different amount is refused", async () => {
    const id = await record();
    const clientKey = crypto.randomUUID();
    await reverse(id, { clientKey, amount: 100 });
    expect((await fail(id, { clientKey, amount: 200 }))?.statusCode).toBe(409);
  });
});

describe("what is never reversed here", () => {
  it("a Stripe payment: 409, nothing written", async () => {
    state.db.payment_allocations!.push({ id: uuid(950), organization: ORG, transaction: STRIPE_TX, payment_request: C.april, fund: "f-op", kind: "payment", amount: 50 });
    expect((await fail(STRIPE_TX, { amount: 50 }))?.statusCode).toBe(409);
    expect(allocsOf(STRIPE_TX)).toHaveLength(1);
    expect(tx(STRIPE_TX).status).toBe("succeeded");
  });

  it("another community's payment, or none: 404", async () => {
    expect((await fail(uuid(999)))?.statusCode).toBe(404);
  });
});

describe("who reverses", () => {
  it("only an admin: a board seat, a manager with billing and an owner read 403; signed out 401", async () => {
    const id = await record();
    for (const who of [WHO.ann, WHO.dee, WHO.bill, WHO.bob]) {
      as(who);
      expect((await fail(id))?.statusCode, String(who.userId)).toBe(403);
    }
    as(WHO.nobody);
    expect((await fail(id))?.statusCode).toBe(401);
    expect(allocsOf(id).filter((a) => a.kind === "refund")).toHaveLength(0);
  });

  it("a community at Records: 404 after the role", async () => {
    const id = await record();
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules = { finance_level: "records" };
    expect((await fail(id))?.statusCode).toBe(404);
    as(WHO.ann);
    expect((await fail(id))?.statusCode).toBe(403);
  });
});

describe("a payment recorded before payments were split across charges (review findings 2 and 5)", () => {
  const LEGACY = uuid(950);
  beforeEach(() => {
    // A cheque recorded by the old route: March shows it paid, no allocation rows.
    Object.assign(charge(C.march), { status: "paid", amount_paid: 300, amount_remaining: 0, paid_at: "2026-03-02T00:00:00Z" });
    state.db.payment_transactions!.push({
      id: LEGACY, organization: ORG, member: ID.memberBob, amount: 300, status: "succeeded", payment_request: C.march,
      description: "Offline payment — March dues", stripe_payment_intent_id: `offline_${crypto.randomUUID()}`, date_created: "2026-03-02T00:00:00Z",
    });
  });

  it("is reversed like any other: its rows are backfilled, the cheque reopens March", async () => {
    const out = await reverse(LEGACY, { amount: 300 });
    expect(out).toMatchObject({ reversed: true, net: 0, status: "refunded" });
    expect(charge(C.march)).toMatchObject({ amount_paid: 0, amount_remaining: 300, paid_at: null });
    expect(allocsOf(LEGACY).map((a) => [a.kind, a.payment_request, a.amount]).sort()).toEqual([
      ["payment", C.march, 300],
      ["refund", C.march, -300],
    ]);
    expect(tx(LEGACY)).toMatchObject({ status: "refunded", net_amount: 0 });
  });

  it("each reversal of one payment is keyed by its place, so two planned from the same rows collide", async () => {
    await reverse(LEGACY, { amount: 100, reason: "refund" });
    await reverse(LEGACY, { amount: 100, reason: "refund" });
    const keys = allocsOf(LEGACY).filter((a) => a.kind === "refund").map((a) => a.dedupe_key);
    expect(keys).toEqual([`refund:offline:${LEGACY}:n0:${C.march}`, `refund:offline:${LEGACY}:n1:${C.march}`]);
    expect(charge(C.march)).toMatchObject({ amount_paid: 100 });
  });
});
