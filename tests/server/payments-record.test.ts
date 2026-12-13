/**
 * POST /api/org/payments/record, rewritten for receivables
 * (docs/spec-receivables.md §4, build step 5): amount, method, reference, the
 * day received, explicit lines or the apply order, credit, a deposit, and a
 * client key that books a replay once. Who records: an admin, any board seat,
 * a manager with `billing` (core/server/utils/billing-access.ts).
 *
 * Before the operator applies the schema (RECEIVABLES_FIELDS unset) the route
 * writes none of the new transaction fields and takes no deposit; after, it
 * writes them all.
 *
 * ORG: Ada is an admin; Ann the treasurer; Dee a director; Max a manager with
 * Full service grants and no `billing`; Bill a manager with `billing`. Bob owns
 * the household the charges are to; Ann's household has one of its own.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";
import { booksRowsFrom, checkBooks } from "#core/shared/money/books-check";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const U = { dee: uuid(303), max: uuid(304), bill: uuid(305) };
const M = { dee: uuid(313), max: uuid(314), bill: uuid(315) };
const WHO = {
  admin: PERSONAS.admin,
  ann: PERSONAS.board,
  dee: { userId: U.dee, memberId: M.dee, office: "director" } as Who,
  max: { userId: U.max, memberId: M.max } as Who,
  bill: { userId: U.bill, memberId: M.bill } as Who,
  bob: PERSONAS.owner,
  nobody: PERSONAS.nobody,
};

const C = {
  march: uuid(801),
  april: uuid(802),
  roof: uuid(803),
  fee: uuid(804),
  canceled: uuid(805),
  paid: uuid(806),
  anns: uuid(807),
  other: uuid(808),
  draft: uuid(809),
};
const DEP = { open: uuid(851), closed: uuid(852), theirs: uuid(853) };

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, allocation_order: "due_date_then_type" } : o)),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.dee, organization: ORG, user: U.dee, first_name: "Dee", last_name: "Diaz", status: "active" },
      { id: M.max, organization: ORG, user: U.max, first_name: "Max", last_name: "Manager", status: "active", role: ROLE.pm, manager_permissions: { projects: true, directory: true, inquiries: true } },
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
      { id: C.fee, organization: ORG, member: ID.memberBob, title: "Late fee", request_type: "late_fee", status: "active", amount: 25, amount_paid: 0, amount_remaining: 25, due_date: "2026-03-01", fund: null },
      { id: C.canceled, organization: ORG, member: ID.memberBob, title: "January dues", request_type: "monthly_dues", status: "canceled", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-01-01" },
      { id: C.paid, organization: ORG, member: ID.memberBob, title: "February dues", request_type: "monthly_dues", status: "paid", amount: 300, amount_paid: 300, amount_remaining: 0, due_date: "2026-02-01" },
      { id: C.draft, organization: ORG, member: ID.memberBob, title: "Draft", request_type: "other", status: "draft", amount: 50, amount_paid: 0, amount_remaining: 50, due_date: "2026-01-15" },
      { id: C.anns, organization: ORG, member: ID.memberAnn, title: "Ann's dues", request_type: "monthly_dues", status: "active", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-03-01" },
      { id: C.other, organization: OTHER, member: ID.memberOther, title: "Theirs", request_type: "other", status: "active", amount: 10, amount_paid: 0, amount_remaining: 10 },
    ],
    payment_deposits: [
      { id: DEP.open, organization: ORG, status: "open" },
      { id: DEP.closed, organization: ORG, status: "closed" },
      { id: DEP.theirs, organization: OTHER, status: "open" },
    ],
    payment_transactions: [],
    payment_allocations: [],
    money_approvals: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
let handler: (e: any) => Promise<any>;
let notified: any[];

const as = (who: Who) => (state.who = who);
const charge = (id: string) => state.db.payment_requests!.find((c) => c.id === id)!;
const txs = () => state.db.payment_transactions ?? [];
const allocs = () => state.db.payment_allocations ?? [];

function body(over: Record<string, unknown> = {}) {
  return {
    orgId: ORG,
    memberId: ID.memberBob,
    amount: 300,
    method: "check",
    reference: "1042",
    receivedOn: "2026-11-14",
    clientKey: crypto.randomUUID(),
    ...over,
  };
}
const record = (over: Record<string, unknown> = {}) => handler(ev({ body: body(over) }));
const fail = async (over: Record<string, unknown> = {}) => (await record(over).catch((e: unknown) => e)) as any;

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("notifyPaymentReceived", async (_d: unknown, input: any) => {
    notified.push(input);
    return true;
  });
  // The level gate as addons.ts decides it, from the community's modules map.
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, key: string) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && featureOn(org.modules, key)) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404, data: { reason: "module_off", module: key } });
  });
  handler = (await import("#core/server/api/org/payments/record.post")).default;
});

beforeEach(() => {
  state.db = db();
  as(WHO.admin);
  fake.reset();
  cap.ledger.length = 0;
  cap.notices.length = 0;
  notified = [];
  vi.stubEnv("RECEIVABLES_FIELDS", "0");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("two partial payments on one charge", () => {
  it("both record: the charge goes partly paid, then paid, with one transaction and one allocation each", async () => {
    const first = await record({ amount: 100, lines: [{ chargeId: C.march, amount: 100 }] });
    expect(first).toMatchObject({ recordedPayment: true, replayed: false, credit: 0 });
    expect(charge(C.march)).toMatchObject({ status: "partially_paid", amount_paid: 100, amount_remaining: 200 });

    const second = await record({ amount: 200, reference: "1043", lines: [{ chargeId: C.march, amount: 200 }] });
    expect(second).toMatchObject({ recordedPayment: true, replayed: false, paidChargeIds: [C.march] });
    expect(charge(C.march)).toMatchObject({ status: "paid", amount_paid: 300, amount_remaining: 0 });

    expect(txs()).toHaveLength(2);
    expect(txs().map((t) => t.amount)).toEqual([100, 200]);
    expect(allocs().map((a) => [a.payment_request, a.kind, a.amount, a.date])).toEqual([
      [C.march, "payment", 100, "2026-11-14"],
      [C.march, "payment", 200, "2026-11-14"],
    ]);
  });
});

describe("the split", () => {
  it("explicit lines across charges and funds; what the lines leave is credit in Operating", async () => {
    const out = await record({ amount: 400, lines: [{ chargeId: C.april, amount: 300 }, { chargeId: C.roof, amount: "50" }] });
    expect(out).toMatchObject({ credit: 50, allocations: [{ fund: "f-op", amount: 300 }, { fund: "f-roof", amount: 50 }] });
    expect(allocs().map((a) => [a.payment_request, a.fund, a.kind, a.amount])).toEqual([
      [C.april, "f-op", "payment", 300],
      [C.roof, "f-roof", "payment", 50],
      [null, "f-op", "credit", 50],
    ]);
    // The lines were the recorder's, not the apply order's: March, older, is untouched.
    expect(charge(C.march)).toMatchObject({ amount_paid: 0, status: "overdue" });
    expect(charge(C.roof)).toMatchObject({ status: "partially_paid", amount_paid: 50 });
    const tx = txs()[0]!;
    expect(tx).toMatchObject({ payment_request: C.april, metadata: { charge_ids: `${C.april},${C.roof}` }, amount: 400 });
  });

  it("no lines: the member's open charges in the community's apply order, the rest credit; drafts, paid and canceled skipped", async () => {
    const out = await record({ amount: 1200 });
    // Due Mar 1: March dues and the roof assessment (by date created, then id), the late fee last; then April.
    expect(allocs().filter((a) => a.kind === "payment").map((a) => [a.payment_request, a.amount])).toEqual([
      [C.march, 300],
      [C.roof, 500],
      [C.fee, 25],
      [C.april, 300],
    ]);
    expect(out.credit).toBe(75);
    expect(allocs().find((a) => a.kind === "credit")).toMatchObject({ fund: "f-op", amount: 75, payment_request: null });
    for (const id of [C.canceled, C.paid, C.draft, C.anns]) expect(allocs().some((a) => a.payment_request === id)).toBe(false);
  });

  it("no lines and nothing open: the whole payment is the member's credit", async () => {
    for (const c of state.db.payment_requests!) if (c.member === ID.memberBob && !["paid", "canceled"].includes(c.status)) c.status = "paid";
    const out = await record({ amount: 80 });
    expect(out).toMatchObject({ credit: 80, allocations: [] });
    expect(allocs()).toEqual([expect.objectContaining({ kind: "credit", amount: 80, payment_request: null, member: ID.memberBob })]);
  });

  it("refuses another community's charge and another household's: no transaction", async () => {
    for (const id of [C.other, C.anns]) {
      const err = await fail({ lines: [{ chargeId: id, amount: 10 }] });
      expect(err?.statusCode).toBe(404);
    }
    expect(txs()).toHaveLength(0);
  });

  it("refuses a canceled charge, and a paid one, with 409", async () => {
    expect((await fail({ lines: [{ chargeId: C.canceled, amount: 300 }] }))?.statusCode).toBe(409);
    expect((await fail({ lines: [{ chargeId: C.paid, amount: 300 }] }))?.statusCode).toBe(409);
    expect(txs()).toHaveLength(0);
  });

  it("refuses lines over the payment, over what a charge owes, twice the same charge, or a bad line amount", async () => {
    for (const lines of [
      [{ chargeId: C.march, amount: 300 }, { chargeId: C.april, amount: 100 }],
      [{ chargeId: C.fee, amount: 30 }],
      [{ chargeId: C.march, amount: 100 }, { chargeId: C.march, amount: 100 }],
      [{ chargeId: C.march, amount: 0 }],
      [{ chargeId: C.march, amount: "1.005" }],
    ]) {
      expect((await fail({ lines }))?.statusCode, JSON.stringify(lines)).toBe(400);
    }
    expect(txs()).toHaveLength(0);
    expect(allocs()).toHaveLength(0);
  });
});

describe("the facts entered", () => {
  it("400 for a bad amount, an unknown method, a future day, a long reference, no key or no household", async () => {
    for (const over of [
      { amount: 0 },
      { amount: "12.345" },
      { method: "bitcoin" },
      { method: "online" },
      { receivedOn: "2999-01-01" },
      { receivedOn: "2026-02-30" },
      { reference: "x".repeat(81) },
      { clientKey: "not-a-uuid" },
      { clientKey: undefined },
      { memberId: "" },
    ]) {
      expect((await fail(over))?.statusCode, JSON.stringify(over)).toBe(400);
    }
    expect(txs()).toHaveLength(0);
  });

  it("404 for a household not in this community", async () => {
    expect((await fail({ memberId: ID.memberOther }))?.statusCode).toBe(404);
  });
});

describe("a replayed client key", () => {
  it("books once and answers with the first payment", async () => {
    const clientKey = crypto.randomUUID();
    const first = await record({ clientKey, lines: [{ chargeId: C.march, amount: 300 }] });
    const again = await record({ clientKey, lines: [{ chargeId: C.march, amount: 300 }] });
    expect(again).toMatchObject({ recordedPayment: true, replayed: true, transactionId: first.transactionId, allocations: first.allocations, credit: 0 });
    expect(txs()).toHaveLength(1);
    expect(txs()[0]!.stripe_payment_intent_id).toBe(`offline_${clientKey}`);
    expect(allocs()).toHaveLength(1);
    expect(cap.ledger.filter((e) => e.event_type === "payment_recorded")).toHaveLength(1);
    expect(notified).toHaveLength(1);
  });

  it("a key reused for a different amount or household is refused, never read as the same payment", async () => {
    const clientKey = crypto.randomUUID();
    await record({ clientKey, amount: 100 });
    expect((await fail({ clientKey, amount: 120 }))?.statusCode).toBe(409);
    expect(txs()).toHaveLength(1);
  });
});

describe("a booking whose allocations failed (review finding 6)", () => {
  afterEach(() => {
    (state as any).fail = undefined;
  });

  it("the retry with the same key finishes it: the charges move, one ledger entry, one receipt", async () => {
    const clientKey = crypto.randomUUID();
    const lines = [{ chargeId: C.march, amount: 300 }];
    (state as any).fail = { failCreate: "payment_allocations" };
    expect(await fail({ clientKey, lines })).toBeInstanceOf(Error);
    expect(txs()).toHaveLength(1);
    expect(txs()[0]!.metadata).toMatchObject({ books_allocations: "1" });
    expect(charge(C.march)).toMatchObject({ amount_paid: 0 });

    (state as any).fail = undefined;
    const again = await record({ clientKey, lines });
    expect(again).toMatchObject({ recordedPayment: true, finished: true, transactionId: txs()[0]!.id, credit: 0 });
    expect(txs()).toHaveLength(1);
    expect(charge(C.march)).toMatchObject({ amount_paid: 300, status: "paid" });
    expect(allocs().map((a) => [a.kind, a.payment_request, a.amount, a.date])).toEqual([["payment", C.march, 300, "2026-11-14"]]);
    expect(cap.ledger.filter((e) => e.event_type === "payment_recorded")).toHaveLength(1);
    expect(notified).toHaveLength(1);

    // A third send is a plain replay.
    expect(await record({ clientKey, lines })).toMatchObject({ replayed: true, transactionId: txs()[0]!.id });
    expect(allocs()).toHaveLength(1);
  });
});

describe("who records", () => {
  it("401 signed out", async () => {
    as(WHO.nobody);
    expect((await fail())?.statusCode).toBe(401);
  });

  it("403 for an owner and a manager without billing (Full service grants or not)", async () => {
    for (const who of [WHO.bob, WHO.max]) {
      as(who);
      expect((await fail())?.statusCode, String(who.userId)).toBe(403);
    }
    expect(txs()).toHaveLength(0);
  });

  it("an admin, a board seat with money:enter and a manager with billing record", async () => {
    for (const who of [WHO.admin, WHO.ann, WHO.dee, WHO.bill]) {
      state.db = db();
      as(who);
      expect(await record({ amount: 25, lines: [{ chargeId: C.fee, amount: 25 }] }), String(who.userId)).toMatchObject({ recordedPayment: true });
      expect(txs()).toHaveLength(1);
      // Authored as who recorded it, not the app token's user (a second write).
      expect(txs()[0]!.user_created).toBe(who.userId);
    }
  });

  it("a community at Records has no payments: 404, after the role (an owner still reads 403)", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules = { finance_level: "records" };
    expect((await fail())?.statusCode).toBe(404);
    as(WHO.bob);
    expect((await fail())?.statusCode).toBe(403);
    expect(txs()).toHaveLength(0);
  });
});

describe("before the schema is applied (RECEIVABLES_FIELDS unset)", () => {
  it("writes none of the new fields; the method, reference, day and recorder go in notes", async () => {
    await record({ amount: 300, notes: "Left in the drop box", lines: [{ chargeId: C.march, amount: 300 }] });
    const tx = txs()[0]!;
    for (const f of ["method", "reference", "received_on", "deposit", "recorded_by"]) expect(tx, f).not.toHaveProperty(f);
    expect(tx.notes).toBe("Check 1042, received 2026-11-14. Recorded by Ada Min.\nLeft in the drop box");
    expect(tx.stripe_payment_intent_id).toMatch(/^offline_[0-9a-f-]{36}$/);
  });

  it("refuses a deposit (the collection is not there to read), with nothing booked", async () => {
    expect((await fail({ depositId: DEP.open }))?.statusCode).toBe(409);
    expect(txs()).toHaveLength(0);
    expect(fake.calls.some((c) => c.collection === "payment_deposits")).toBe(false);
  });
});

describe("after the schema is applied (RECEIVABLES_FIELDS=1)", () => {
  beforeEach(() => vi.stubEnv("RECEIVABLES_FIELDS", "1"));

  it("writes method, reference, day received, deposit and recorder on the transaction", async () => {
    as(WHO.ann);
    await record({ notes: "Left in the drop box", depositId: DEP.open, lines: [{ chargeId: C.march, amount: 300 }] });
    expect(txs()[0]).toMatchObject({
      method: "check",
      reference: "1042",
      received_on: "2026-11-14",
      deposit: DEP.open,
      recorded_by: WHO.ann.userId,
      notes: "Left in the drop box",
    });
  });

  it("refuses a closed deposit and another community's", async () => {
    expect((await fail({ depositId: DEP.closed }))?.statusCode).toBe(409);
    expect((await fail({ depositId: DEP.theirs }))?.statusCode).toBe(404);
    expect(txs()).toHaveLength(0);
  });
});

describe("the record", () => {
  it("writes payment_recorded with how, when and where it went, and tells the member", async () => {
    await record({ amount: 350, lines: [{ chargeId: C.march, amount: 300 }] });
    const entry = cap.ledger.find((e) => e.event_type === "payment_recorded")!;
    expect(entry.summary).toBe("Check 1042 for $350.00 from Bob Diaz toward March dues, received Nov 14, 2026.");
    expect(entry).toMatchObject({ visibility: "board", actor_user: WHO.admin.userId });
    expect(entry.payload).toMatchObject({
      source: "manual",
      method: "check",
      reference: "1042",
      received_on: "2026-11-14",
      member_id: ID.memberBob,
      amount: 350,
      allocations: [{ fund: "f-op", amount: 300 }],
      credit: 50,
    });
    expect(notified).toEqual([expect.objectContaining({ organizationId: ORG, memberId: ID.memberBob, amount: 350, label: "March dues" })]);
  });
});

describe("the home a payment is for (spec-payments-desk §17.2)", () => {
  const [A, B] = [uuid(961), uuid(962)];
  beforeEach(() => {
    state.db.hoa_units = [{ id: A, organization: ORG, unit_number: "7" }, { id: B, organization: ORG, unit_number: "8" }];
    state.db.hoa_member_units = [
      { id: "l1", member_id: ID.memberBob, unit_id: A, member_type: "owner" },
      { id: "l2", member_id: ID.memberBob, unit_id: B, member_type: "owner" },
    ];
    charge(C.march).unit = A;
    charge(C.april).unit = B;
    charge(C.roof).unit = A;
    charge(C.fee).unit = A;
  });

  it("takes the one home of its lines, and none when they span two", async () => {
    await record({ lines: [{ chargeId: C.march, amount: 300 }] });
    expect(txs()[0]!.unit).toBe(A);
    await record({ amount: 325, lines: [{ chargeId: C.april, amount: 300 }, { chargeId: C.fee, amount: 25 }] });
    expect(txs()[1]!.unit).toBeNull();
  });

  it("For one home pays that home's charges only and carries it", async () => {
    await record({ unit: B, amount: 400 });
    expect(txs()[0]!.unit).toBe(B);
    expect(allocs().filter((a) => a.kind === "payment").map((a) => a.payment_request)).toEqual([C.april]);
  });

  it("refuses another home's charge under For, and a home that is not theirs", async () => {
    expect((await fail({ unit: B, lines: [{ chargeId: C.march, amount: 300 }] }))?.statusCode).toBe(409);
    expect((await fail({ unit: uuid(999) }))?.statusCode).toBe(422);
    expect(txs()).toHaveLength(0);
  });
});

describe("interest up to the day received (spec-payments-desk §19.3)", () => {
  const withInterest = () => {
    Object.assign(state.db.hoa_organizations!.find((o) => o.id === ORG)!, {
      allocation_order: "interest_first",
      payment_grace_period_days: 0,
      interest_enabled: true,
      interest_rate: 18,
      interest_rate_history: [{ from: "2026-01-01", rate: 18 }],
    });
    state.db.quickbooks_links = [];
    state.db.opening_adjustments = [];
    // One $300 charge due Nov 1, so the days are plain.
    state.db.payment_requests = [
      { id: C.march, organization: ORG, member: ID.memberBob, unit: null, title: "November dues", request_type: "monthly_dues", status: "overdue", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-11-01", source: "schedule", metadata: null, fund: null },
    ];
  };
  const interest = () => state.db.payment_requests!.filter((c) => c.request_type === "interest");

  it("with no lines, posts the interest first and pays it before the dues", async () => {
    withInterest();
    await record({ amount: 100, receivedOn: "2026-11-14" });
    // 13 days of 18% on $300.
    expect(interest().map((c) => [c.period_start, c.period_end, c.amount])).toEqual([["2026-11-02", "2026-11-14", 1.92]]);
    expect(allocs().map((a) => [a.payment_request, a.amount])).toEqual([
      [interest()[0]!.id, 1.92],
      [C.march, 98.08],
    ]);
  });

  it("books the sheet's line for interest not posted yet, once", async () => {
    withInterest();
    const key = `interest:${C.march}:to:2026-11-14`;
    const clientKey = crypto.randomUUID();
    const lines = [{ chargeId: key, amount: 1.92 }, { chargeId: C.march, amount: 98.08 }];
    await record({ amount: 100, receivedOn: "2026-11-14", clientKey, lines });
    expect(allocs().map((a) => [a.payment_request, a.amount])).toEqual([
      [interest()[0]!.id, 1.92],
      [C.march, 98.08],
    ]);
    // A replay books and posts nothing more.
    await expect(record({ amount: 100, receivedOn: "2026-11-14", clientKey, lines })).resolves.toMatchObject({ replayed: true });
    expect(interest()).toHaveLength(1);
    expect(txs()).toHaveLength(1);
  });

  it("refuses a line for interest that is not owed on that day, and writes no payment", async () => {
    withInterest();
    const out = await fail({ amount: 100, receivedOn: "2026-11-14", lines: [{ chargeId: `interest:${C.march}:to:2026-11-30`, amount: 1 }] });
    expect(out.statusCode).toBe(409);
    expect(txs()).toHaveLength(0);
  });
});

describe("a balance brought forward's fees part (spec-payments-desk §19.4, D-76)", () => {
  it("with no lines under interest_first, is paid before older dues", async () => {
    Object.assign(state.db.hoa_organizations!.find((o) => o.id === ORG)!, { allocation_order: "interest_first" });
    state.db.payment_requests = [
      { id: C.march, organization: ORG, member: ID.memberBob, unit: null, title: "November dues", request_type: "monthly_dues", status: "overdue", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-01-01", metadata: null, fund: null },
      { id: C.april, organization: ORG, member: ID.memberBob, unit: null, title: "Balance brought forward, fees and interest", request_type: "balance_forward", status: "active", amount: 60, amount_paid: 0, amount_remaining: 60, due_date: "2026-11-01", metadata: { part: "fees", year: 2025 }, fund: null },
    ];
    await record({ amount: 100, receivedOn: "2026-11-14" });
    expect(allocs().map((a) => [a.payment_request, a.amount])).toEqual([
      [C.april, 60],
      [C.march, 40],
    ]);
  });
});

describe("money received before interest already posted (4.9c)", () => {
  const LINE = uuid(880);
  const posted = () => {
    Object.assign(state.db.hoa_organizations!.find((o) => o.id === ORG)!, {
      allocation_order: "interest_first",
      payment_grace_period_days: 0,
      interest_enabled: true,
      interest_rate: 18,
      interest_rate_history: [{ from: "2026-01-01", rate: 18 }],
    });
    state.db.quickbooks_links = [];
    state.db.opening_adjustments = [];
    state.db.payment_requests = [
      { id: C.march, organization: ORG, member: ID.memberBob, unit: null, title: "November dues", request_type: "monthly_dues", status: "overdue", amount: 300, amount_paid: 0, amount_remaining: 300, due_date: "2026-11-01", source: "schedule", metadata: null, fund: null },
      // Posted through the 15th: Nov 2–15 at 18% on $300.
      { id: LINE, organization: ORG, member: ID.memberBob, unit: null, title: "Interest on November dues, Nov 2–15", request_type: "interest", status: "active", amount: 2.07, amount_paid: 0, amount_remaining: 2.07, due_date: "2026-11-15", source: "interest", source_id: C.march, period_start: "2026-11-02", period_end: "2026-11-15", date_created: "2026-11-15T00:00:00Z", metadata: null, fund: null },
    ];
  };
  const memos = () => txs().filter((t) => t.method === "credit_memo");
  const charge = (id: string) => state.db.payment_requests!.find((c) => c.id === id)!;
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

  it("takes back the days after the day received, leaving what an on-time entry would", async () => {
    posted();
    // $300 and Nov 2–5's $0.59, paid on the 5th.
    const out = await record({ amount: 300.59, receivedOn: "2026-11-05" });
    expect(out.interestBack).toBe(1.48);
    expect(memos()).toEqual([expect.objectContaining({ amount: 1.48, member: ID.memberBob, received_on: "2026-11-05" })]);
    expect([charge(C.march), charge(LINE)].map((c) => [c.amount_remaining, c.status])).toEqual([[0, "paid"], [0, "paid"]]);
    // The memo's credit is all used: the household holds none.
    const held = allocs().filter((a) => !a.payment_request).reduce((s, a) => s + Math.round(a.amount * 100), 0);
    expect(held).toBe(0);
    expect(books()).toEqual([]);
  });

  it("takes back only what the part paid had earned since", async () => {
    posted();
    await record({ amount: 100, receivedOn: "2026-11-05" });
    expect(memos().map((t) => t.amount)).toEqual([0.48]);
    expect(charge(C.march).amount_remaining).toBe(201.59);
    expect(books()).toEqual([]);
  });

  it("adds nothing on a replay", async () => {
    posted();
    const clientKey = crypto.randomUUID();
    await record({ amount: 300.59, receivedOn: "2026-11-05", clientKey });
    const rows = allocs().length;
    await expect(record({ amount: 300.59, receivedOn: "2026-11-05", clientKey })).resolves.toMatchObject({ replayed: true });
    expect(memos()).toHaveLength(1);
    expect(allocs()).toHaveLength(rows);
    expect(books()).toEqual([]);
  });

  it("takes nothing back when the money arrived after the last day posted", async () => {
    posted();
    const out = await record({ amount: 100, receivedOn: "2026-11-15" });
    expect(out.interestBack).toBeUndefined();
    expect(memos()).toEqual([]);
  });

  it("gives the interest back when the check bounces, once", async () => {
    posted();
    const { transactionId } = await record({ amount: 300.59, receivedOn: "2026-11-05" });
    const reverse = (await import("#core/server/api/org/payments/[id]/reverse.post")).default;
    const body = { orgId: ORG, amount: 300.59, reason: "returned", clientKey: crypto.randomUUID() };
    await reverse(ev({ params: { id: transactionId }, body }));
    // Both are owed as if the check had never come, and the memo is spent.
    expect([charge(C.march), charge(LINE)].map((c) => c.amount_remaining)).toEqual([300, 2.07]);
    expect(memos()).toEqual([expect.objectContaining({ status: "refunded", net_amount: 0 })]);
    expect(books()).toEqual([]);
    const rows = allocs().length;
    await reverse(ev({ params: { id: transactionId }, body }));
    expect(allocs()).toHaveLength(rows);
  });

  it("works the interest again when part of the payment is reversed, once (4.6)", async () => {
    posted();
    vi.stubEnv("RECEIVABLES_FIELDS", "1");
    const { transactionId } = await record({ amount: 300.59, receivedOn: "2026-11-05" });
    expect(memos().map((t) => t.amount)).toEqual([1.48]);
    const reverse = (await import("#core/server/api/org/payments/[id]/reverse.post")).default;
    // $200 of the check comes back, off the dues: $98.52 stood on them from the 5th
    // (interest first took $2.07), and Nov 6–15 at 18% on it is $0.49.
    const body = { orgId: ORG, amount: 200, reason: "returned", clientKey: crypto.randomUUID(), lines: [{ chargeId: C.march, amount: 200 }] };
    await reverse(ev({ params: { id: transactionId }, body }));
    // The first memo is reversed; the new one takes back only what the rest earned since.
    expect(memos().map((t) => [t.amount, t.status])).toEqual([[1.48, "refunded"], [0.49, "succeeded"]]);
    expect(memos()[1]!.stripe_payment_intent_id).toBe(`interest_back_${transactionId}:n0`);
    expect(books()).toEqual([]);
    const rows = allocs().length;
    await reverse(ev({ params: { id: transactionId }, body }));
    expect(allocs()).toHaveLength(rows);
    expect(memos()).toHaveLength(2);
    // The rest bounces too: every memo is reversed, and both are owed in full.
    await reverse(ev({ params: { id: transactionId }, body: { orgId: ORG, amount: 100.59, reason: "returned", clientKey: crypto.randomUUID() } }));
    expect(memos().map((t) => t.status)).toEqual(["refunded", "refunded"]);
    expect([charge(C.march), charge(LINE)].map((c) => c.amount_remaining)).toEqual([300, 2.07]);
    expect(books()).toEqual([]);
  });
});
