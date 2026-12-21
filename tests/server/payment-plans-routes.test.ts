/**
 * Payment plans through the routes (docs/spec-payment-plans.md §5, §12):
 *
 *   GET  /api/org/money/payment-plans/preview        the schedule before the ask
 *   POST /api/org/money/payment-plans                the ask
 *   POST /api/org/money/payment-plans/[id]/withdraw  taken back
 *   POST /api/org/money/payment-plans/[id]/schedule  the board changes count or date
 *   POST /api/org/money/payment-plans/[id]/end       the board asks to end it
 *   POST /api/org/money/approvals/[id]/decide        the rule; approved, settlePlan
 *
 * The board of ORG: Ann (Treasurer), Pat (President), Sam (Secretary). Bob owns
 * Unit 12 and owes $300 October dues and $150 of an assessment, both past due.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { booksReadSpecs, booksRowsFrom, checkBooks } from "#core/shared/money/books-check";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
// The real checks cache per process; these follow the test's rows.
const lead = { demo: false, quickbooks: false };
vi.mock("#core/server/utils/demo", () => ({ isDemoOrg: async () => lead.demo }));
vi.mock("#core/server/utils/quickbooks", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  accountingLead: async () => lead.quickbooks,
  requireNoAccountingLead: async () => {
    if (lead.quickbooks) throw Object.assign(new Error("QuickBooks leads"), { statusCode: 409 });
  },
  requireOurs: async () => {
    if (lead.quickbooks) throw Object.assign(new Error("QuickBooks leads"), { statusCode: 409 });
  },
}));

const U = { pat: uuid(301), sam: uuid(302) };
const M = { pat: uuid(311), sam: uuid(312) };
const WHO = {
  admin: PERSONAS.admin,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  pat: { userId: U.pat, memberId: M.pat, office: "president" } as Who,
  sam: { userId: U.sam, memberId: M.sam, office: "secretary" } as Who,
  bob: PERSONAS.owner,
  other: PERSONAS.editor,
  nobody: PERSONAS.nobody,
};
const UNIT = uuid(400);
const C = { dues: uuid(901), roof: uuid(902), next: uuid(903) };

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, allocation_order: "due_date_then_type", payment_grace_period_days: 15, payment_plan_rules: null, is_demo: false, interest_enabled: false } : o,
    ),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.pat, organization: ORG, user: U.pat, first_name: "Pat", last_name: "Park", status: "active" },
      { id: M.sam, organization: ORG, user: U.sam, first_name: "Sam", last_name: "Lee", status: "active" },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(321), hoa_member: M.pat, title: "president", status: "published", term_start: "2026-01-01", term_end: null },
      { id: uuid(322), hoa_member: M.sam, title: "secretary", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    hoa_units: [{ id: UNIT, organization: ORG, unit_number: "12" }],
    hoa_member_units: [{ id: uuid(401), member_id: ID.memberBob, unit_id: UNIT, member_type: "owner", end_date: null, is_primary_unit: true }],
    finance_funds: [{ id: "f-op", organization: ORG, name: "Operating", kind: "operating", status: "active", date_created: "2026-01-01" }],
    payment_requests: [
      charge(C.dues, "October dues", "monthly_dues", 300, 0, "2026-10-01"),
      charge(C.roof, "Roof assessment", "assessment", 250, 100, "2026-11-01"),
      charge(C.next, "February dues", "monthly_dues", 300, 0, "2027-02-01"),
    ],
    payment_plans: [],
    payment_transactions: [],
    payment_allocations: [],
    payment_methods: [],
    opening_adjustments: [],
    quickbooks_links: [],
    money_approvals: [],
    money_approval_decisions: [],
  };
}

function charge(id: string, title: string, type: string, amount: number, paid: number, due: string) {
  return {
    id, organization: ORG, member: ID.memberBob, unit: UNIT, title, request_type: type, status: paid ? "partially_paid" : "active",
    amount, amount_paid: paid, amount_remaining: amount - paid, due_date: due, date_created: `${due}T08:00:00Z`, source: "schedule", fund: "f-op", metadata: null,
  };
}

const state: { who: Who; db: Db } = { who: WHO.bob, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
let moduleOff = false;
const h: Record<string, (e: any) => Promise<any>> = {};
const ROUTES = {
  preview: "#core/server/api/org/money/payment-plans/preview.get",
  ask: "#core/server/api/org/money/payment-plans/index.post",
  withdraw: "#core/server/api/org/money/payment-plans/[id]/withdraw.post",
  schedule: "#core/server/api/org/money/payment-plans/[id]/schedule.post",
  end: "#core/server/api/org/money/payment-plans/[id]/end.post",
  decide: "#core/server/api/org/money/approvals/[id]/decide.post",
  approvals: "#core/server/api/org/money/approvals/index.get",
  mine: "#core/server/api/org/money/my-charges/index.get",
  statement: "#core/server/api/org/receivables/statement.get",
  desk: "#core/server/api/org/money/desk.get",
  autopay: "#core/server/api/org/money/payment-plans/[id]/autopay.post",
  detail: "#core/server/api/org/money/my-charges/[id].get",
  waive: "#core/server/api/org/money/charges/[id]/waive.post",
  move: "#core/server/api/org/money/charges/[id]/move.post",
};

const as = (who: Who) => (state.who = who);
const table = (name: string) => state.db[name]!;
const plan = () => table("payment_plans").at(-1)!;
const chargeRow = (id: string) => table("payment_requests").find((c) => c.id === id)!;
const installments = () => table("payment_requests").filter((c) => c.source === "plan");
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));
const org = () => table("hoa_organizations").find((o) => o.id === ORG)!;

const askBody = (over: Record<string, unknown> = {}) => ({ orgId: ORG, unitId: UNIT, count: 3, firstDue: "2027-02-01", autopay: false, clientKey: crypto.randomUUID(), ...over });
const ask = (over: Record<string, unknown> = {}) => h.ask!(ev({ body: askBody(over) }));
const decide = (approvalId: string, decision: "approve" | "reject", note?: string) =>
  h.decide!(ev({ params: { id: approvalId }, body: { orgId: ORG, decision, ...(note ? { note } : {}) } }));
const approve = async (approvalId: string) => {
  as(WHO.pat);
  await decide(approvalId, "approve");
  as(WHO.sam);
  return decide(approvalId, "approve");
};
/** Bob asks, two seats approve. */
const running = async () => {
  as(WHO.bob);
  const res = await ask();
  await approve(res.approval.id);
  return res;
};
const books = async () => {
  const read = await (await import("#core/server/utils/directus-graphql")).readItemsBatchRest(booksReadSpecs(ORG) as never);
  const result = checkBooks(booksRowsFrom(read as never), { mode: "test", now: new Date() });
  return result.rules.filter((r) => [18, 26].includes(r.rule));
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireModule", async () => {
    if (moduleOff) throw Object.assign(new Error("off"), { statusCode: 404 });
  });
  vi.stubGlobal("requireMembership", async () => {
    if (!state.who.memberId) throw Object.assign(new Error("members only"), { statusCode: 403 });
    return { isMember: true, memberId: state.who.memberId };
  });
  vi.stubGlobal("rememberOrgGate", () => undefined);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: state.who.userId }));
  vi.stubGlobal("isStripeLiveMode", () => false);
  for (const path of ["#core/server/utils/billing-access", "#core/server/utils/receivables"]) {
    for (const [k, v] of Object.entries(await import(/* @vite-ignore */ path))) vi.stubGlobal(k, v);
  }
  for (const [k, path] of Object.entries(ROUTES)) h[k] = (await import(/* @vite-ignore */ path)).default;
});

afterAll(() => vi.useRealTimers());

beforeEach(() => {
  vi.setSystemTime(new Date("2027-01-10T15:00:00Z"));
  state.db = db();
  moduleOff = false;
  lead.demo = false;
  lead.quickbooks = false;
  as(WHO.bob);
  fake.reset();
  cap.notices.length = 0;
  cap.ledger.length = 0;
});

describe("preview", () => {
  const preview = (query: Record<string, unknown> = {}) => h.preview!(ev({ query: { orgId: ORG, unitId: UNIT, count: "3", ...query } }));

  it("prices the schedule and writes nothing", async () => {
    const res = await preview();
    expect(res).toMatchObject({ unit: "Unit 12", totalCents: 45000, refused: null, scheduleRefused: null });
    expect(res.covered.map((c: any) => c.id)).toEqual([C.dues, C.roof]);
    expect(res.installments.map((i: any) => [i.due, i.cents])).toEqual([["2027-02-01", 15000], ["2027-03-01", 15000], ["2027-04-01", 15000]]);
    expect(res.lines).toHaveLength(3);
    expect(writes()).toHaveLength(0);
  });

  it("says why a count cannot be had", async () => {
    expect((await preview({ count: "24" })).scheduleRefused).toContain("2 to 12");
  });

  it("is readable in the demo, and refused while QuickBooks leads", async () => {
    lead.demo = true;
    await expect(preview()).resolves.toMatchObject({ totalCents: 45000 });
    lead.quickbooks = true;
    await expect(preview()).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("the ask: guards, in order", () => {
  it("401 signed out, 403 a stranger and another household", async () => {
    as(WHO.nobody);
    await expect(ask()).rejects.toMatchObject({ statusCode: 401 });
    as({ userId: uuid(77), memberId: null });
    await expect(ask()).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.other);
    await expect(ask({ memberId: ID.memberBob })).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toHaveLength(0);
  });

  it("404 with Payments off, then 403 in the demo", async () => {
    moduleOff = true;
    lead.demo = true;
    await expect(ask()).rejects.toMatchObject({ statusCode: 404 });
    moduleOff = false;
    await expect(ask()).rejects.toMatchObject({ statusCode: 403, message: "Payment plans are read only in the demo." });
    expect(writes()).toHaveLength(0);
  });

  it("owners may not ask where the community says so; staff still can", async () => {
    org().payment_plan_rules = { owners_may_ask: false };
    await expect(ask()).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.ann);
    await expect(ask({ memberId: ID.memberBob })).resolves.toMatchObject({ plan: { status: "asked" } });
  });

  it("422 for a member who no longer owns the home", async () => {
    table("hoa_member_units")[0]!.end_date = "2026-12-31";
    await expect(ask()).rejects.toMatchObject({ statusCode: 422 });
  });

  it("409 while the board decides a waiver on a covered charge", async () => {
    table("money_approvals").push({ id: uuid(950), organization: ORG, kind: "waive", charge: C.dues, state: "pending", excluded: [], round: 1 });
    await expect(ask()).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("the ask", () => {
  it("writes the plan and its approval, and tells the board", async () => {
    const res = await ask();
    expect(res).toMatchObject({ replayed: false, plan: { status: "asked", totalCents: 45000 }, approval: { state: "pending" } });
    expect(plan()).toMatchObject({ status: "asked", total_cents: 45000, covered: [C.dues, C.roof], open_key: `${ORG}:${ID.memberBob}:${UNIT}`, approval: res.approval.id });
    expect(table("money_approvals")[0]).toMatchObject({ kind: "plan", payment_plan: plan().id, amount: 450, lines: { action: "ask" } });
    expect(cap.notices[0]).toMatchObject({ subject: "A payment plan needs your approval" });
    expect(cap.notices[0].message).toContain("Unit 12 asks to pay $450.00 in 3 monthly payments of $150.00");
    // Nothing owed changed.
    expect(chargeRow(C.dues)).toMatchObject({ status: "active", amount_remaining: 300 });
    expect(installments()).toHaveLength(0);
  });

  it("answers a replay with the first, and refuses a second ask on the home", async () => {
    const body = askBody();
    const first = await h.ask!(ev({ body }));
    const again = await h.ask!(ev({ body }));
    expect(again).toMatchObject({ replayed: true, plan: { id: first.plan.id } });
    expect(table("payment_plans")).toHaveLength(1);
    expect(table("money_approvals")).toHaveLength(1);
    await expect(ask()).rejects.toMatchObject({ statusCode: 409 });
  });

  it("refuses a waive or move on a covered charge while the board decides the plan (7.3)", async () => {
    const res = await ask();
    as(WHO.admin);
    const waive = (id: string) => h.waive!(ev({ params: { id }, body: { orgId: ORG, reason: "Hardship" } }));
    const move = (id: string) => h.move!(ev({ params: { id }, body: { orgId: ORG, member: M.pat, reason: "Wrong home" } }));
    await expect(waive(C.dues)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("payment plan") });
    await expect(move(C.roof)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("payment plan") });
    expect(table("money_approvals").filter((a) => a.kind !== "plan")).toHaveLength(0);
    // A charge the plan does not cover is asked as before; withdrawn, the covered one is too.
    await expect(waive(C.next)).resolves.toMatchObject({ approval: { state: "pending" } });
    as(WHO.bob);
    await h.withdraw!(ev({ params: { id: res.plan.id }, body: { orgId: ORG } }));
    as(WHO.admin);
    await expect(waive(C.dues)).resolves.toMatchObject({ approval: { state: "pending" } });
  });

  it("shows on the approvals screen with its headline and covered charges", async () => {
    await ask();
    as(WHO.pat);
    const res = await h.approvals!(ev({ query: { orgId: ORG } }));
    const item = (res.items ?? res.approvals ?? res)[0];
    expect(item.subject).toMatchObject({ type: "plan", phrase: "Payment plan for Unit 12 — $450.00 in 3 payments", amount: 450 });
    expect(item.subject.covered.map((c: any) => c.amount)).toEqual([300, 150]);
  });
});

describe("approved", () => {
  it("closes the covered charges, bills the installments once, and keeps the books", async () => {
    await running();
    expect(plan()).toMatchObject({ status: "active" });
    expect(plan().approved_at).toBeTruthy();
    expect(plan().moved).toEqual([
      { charge: C.dues, fund: "f-op", request_type: "monthly_dues", cents: 30000, amount_before: 300 },
      { charge: C.roof, fund: "f-op", request_type: "assessment", cents: 15000, amount_before: 250 },
    ]);
    // Nothing paid on the dues: canceled. Part paid: lowered to what was paid.
    expect(chargeRow(C.dues)).toMatchObject({ status: "canceled", amount: 300, metadata: { plan: plan().id } });
    expect(chargeRow(C.roof)).toMatchObject({ status: "paid", amount: 100, amount_remaining: 0, metadata: { plan: plan().id } });
    expect(installments().map((c) => [c.dedupe_key, c.amount, c.due_date, c.request_type])).toEqual([
      [`plan:${plan().id}:1:1`, 150, "2027-02-01", "monthly_dues"],
      [`plan:${plan().id}:2:1`, 150, "2027-03-01", "monthly_dues"],
      [`plan:${plan().id}:3:1`, 150, "2027-04-01", "assessment"],
    ]);
    expect(installments()[0]).toMatchObject({ title: "Payment plan 1 of 3", user_created: U.sam, member: ID.memberBob, unit: UNIT, fund: "f-op", metadata: { plan_line: { n: 1, of: 3, k: 1, cents: 15000 } } });
    expect(table("money_approvals")[0]).toMatchObject({ state: "approved" });
    expect(table("money_approvals")[0]!.executed_at).toBeTruthy();
    expect(cap.ledger.filter((e) => e.event_type === "payment_plan_approved")).toHaveLength(1);
    const owner = cap.notices.find((n) => n.subject === "Your payment plan is approved")!;
    expect(owner.recipientUserIds).toEqual([ID.userBob]);
    expect(owner.email.bodyHtml).toContain("Payment 3: $150.00 due");
    expect((await books()).map((r) => [r.rule, r.ok])).toEqual([[18, true], [26, true]]);
  });

  it("with interest on, the interest to the ask day moves with its charge and the books stay green", async () => {
    Object.assign(org(), { interest_enabled: true, interest_rate_history: [{ from: "2026-01-01", rate: 18 }] });
    await running();
    const interest = table("payment_requests").filter((c) => c.request_type === "interest" && c.source === "interest");
    expect(interest.length).toBeGreaterThan(0);
    expect(interest.every((c) => c.status === "canceled" && c.metadata.plan === plan().id)).toBe(true);
    expect(installments().reduce((t, c) => t + Math.round(c.amount * 100), 0)).toBe(plan().total_cents);
    expect((await books()).map((r) => [r.rule, r.ok])).toEqual([[18, true], [26, true]]);
  });

  it("a stopped run is finished by the next resettle, and nothing is written twice", async () => {
    await running();
    // As if the run died after two installments: the approval still open, the plan still asked.
    table("money_approvals")[0]!.state = "pending";
    plan().status = "asked";
    state.db.payment_requests = table("payment_requests").filter((c) => c.dedupe_key !== `plan:${plan().id}:3:1`);
    const { resettleCommunity } = await import("#core/server/utils/money-approvals");
    await resettleCommunity(ORG, { userId: null, name: "HOA Connect", email: null });
    expect(installments().map((c) => c.amount)).toEqual([150, 150, 150]);
    expect(chargeRow(C.roof)).toMatchObject({ amount: 100 });
    expect(plan().status).toBe("active");
    fake.reset();
    await resettleCommunity(ORG, { userId: null, name: "HOA Connect", email: null });
    expect(writes()).toHaveLength(0);
  });

  it("money paid before approval comes off the last installment", async () => {
    const res = await ask();
    Object.assign(chargeRow(C.dues), { status: "partially_paid", amount_paid: 100, amount_remaining: 200 });
    table("payment_allocations").push({ id: "al1", organization: ORG, kind: "payment", amount: "100.00", payment_request: C.dues, member: ID.memberBob });
    await approve(res.approval.id);
    // Payment 2 finishes the dues and starts the assessment: two lines.
    expect(installments().map((c) => [c.metadata.plan_line.n, c.amount])).toEqual([[1, 150], [2, 50], [2, 100], [3, 50]]);
    expect(chargeRow(C.dues)).toMatchObject({ status: "paid", amount: 100 });
    expect((await books()).find((r) => r.rule === 26)!.ok).toBe(true);
  });

  it("closes the ask when more is owed than was asked", async () => {
    const res = await ask();
    Object.assign(chargeRow(C.roof), { status: "active", amount_paid: 0, amount_remaining: 250 });
    await approve(res.approval.id);
    expect(plan()).toMatchObject({ status: "withdrawn", open_key: null });
    expect(installments()).toHaveLength(0);
    expect(cap.notices.find((n) => n.subject === "Your payment plan ask is closed")!.message).toContain("Ask again");
  });

  it("is refused in the demo and while QuickBooks leads, the ask left waiting", async () => {
    const res = await ask();
    as(WHO.pat);
    lead.demo = true;
    await expect(decide(res.approval.id, "approve")).rejects.toMatchObject({ statusCode: 403 });
    lead.demo = false;
    lead.quickbooks = true;
    await expect(decide(res.approval.id, "approve")).rejects.toMatchObject({ statusCode: 409 });
    as(WHO.bob);
    await expect(ask()).rejects.toMatchObject({ statusCode: 409 });
    expect(plan().status).toBe("asked");
    expect(table("money_approval_decisions")).toHaveLength(0);
  });
});

describe("rejected or withdrawn: the hold ends", () => {
  const held = async () => (await (await import("#core/server/utils/interest-to-date")).readCollectionInputs(ORG, {})).onTheirWay;

  it("holds what is covered while asked; rejected, the interest held back is posted by the next run", async () => {
    Object.assign(org(), { interest_enabled: true, interest_rate_history: [{ from: "2026-01-01", rate: 18 }] });
    const { previewInterest } = await import("#core/server/utils/interest-to-date");
    const res = await ask();
    // The interest posted to the ask day is covered too, and held with its charges.
    expect([...(await held())].sort()).toEqual([...plan().covered].sort());
    expect(plan().covered).toEqual(expect.arrayContaining([C.dues, C.roof]));
    // The asked plan's covered total includes interest to the ask day; no more runs while it waits.
    expect((await previewInterest(ORG, ID.memberBob, "2027-01-09")).drafts).toHaveLength(0);
    as(WHO.pat);
    await decide(res.approval.id, "reject", "Pay the roof first");
    as(WHO.sam);
    await decide(res.approval.id, "reject");
    expect(plan()).toMatchObject({ status: "rejected", open_key: null });
    expect((await held()).size).toBe(0);
    vi.setSystemTime(new Date("2027-03-10T15:00:00Z"));
    const after = (await previewInterest(ORG, ID.memberBob, "2027-03-09")).drafts;
    expect(after.some((d) => d.parent === C.dues)).toBe(true);
    expect(cap.notices.find((n) => n.subject === "Your payment plan was not approved")!.message).toContain("Pay the roof first");
  });

  it("the owner withdraws an ask; a running plan can't be", async () => {
    const res = await ask();
    as(WHO.other);
    await expect(h.withdraw!(ev({ params: { id: res.plan.id }, body: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.bob);
    await h.withdraw!(ev({ params: { id: res.plan.id }, body: { orgId: ORG } }));
    expect(plan()).toMatchObject({ status: "withdrawn", open_key: null });
    expect(table("money_approvals")[0]!.state).toBe("superseded");
    const second = await ask();
    await approve(second.approval.id);
    as(WHO.bob);
    await expect(h.withdraw!(ev({ params: { id: second.plan.id }, body: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("the board changes the schedule", () => {
  it("opens the next round, which whoever changed it cannot decide", async () => {
    const res = await ask();
    as(WHO.bob);
    await expect(h.schedule!(ev({ params: { id: res.plan.id }, body: { orgId: ORG, count: 2, firstDue: "2027-02-01" } }))).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.ann);
    const next = await h.schedule!(ev({ params: { id: res.plan.id }, body: { orgId: ORG, count: 2, firstDue: "2027-02-01" } }));
    expect(next.approval.round).toBe(2);
    expect(next.installments.map((i: any) => i.cents)).toEqual([22500, 22500]);
    await expect(decide(next.approval.id, "approve")).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("who decides (7.3)", () => {
  const UNIT13 = uuid(402);
  const behind = () => {
    table("hoa_units").push({ id: UNIT13, organization: ORG, unit_number: "13" });
    table("hoa_member_units").push({ id: uuid(403), member_id: M.pat, unit_id: UNIT13, member_type: "owner", end_date: null, is_primary_unit: true });
    table("payment_requests").push({ ...charge(uuid(904), "October dues", "monthly_dues", 300, 0, "2026-10-01"), member: M.pat, unit: UNIT13 });
  };

  it("a board seat never decides their own household's plan, even when the office asked for it", async () => {
    behind();
    as(WHO.admin);
    const res = await ask({ memberId: M.pat, unitId: UNIT13 });
    as(WHO.pat);
    await expect(decide(res.approval.id, "approve")).rejects.toMatchObject({ statusCode: 403, message: expect.stringContaining("your own payment plan") });
    as(WHO.ann);
    await decide(res.approval.id, "approve");
    as(WHO.sam);
    await decide(res.approval.id, "approve");
    expect(plan()).toMatchObject({ member: M.pat, status: "active" });
    // Nor whether to end it.
    as(WHO.sam);
    const end = await h.end!(ev({ params: { id: plan().id }, body: { orgId: ORG, reason: "Missed three" } }));
    as(WHO.pat);
    await expect(decide(end.approval.id, "reject")).rejects.toMatchObject({ statusCode: 403 });
  });

  it("an ask whose household is gone is withdrawn only by whoever asked or an admin", async () => {
    const res = await ask();
    plan().member = null;
    as(WHO.other);
    await expect(h.withdraw!(ev({ params: { id: res.plan.id }, body: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.admin);
    await expect(h.withdraw!(ev({ params: { id: res.plan.id }, body: { orgId: ORG } }))).resolves.toMatchObject({ status: "withdrawn" });
  });
});

describe("ending a running plan", () => {
  it("approved, what is not yet due is due that day", async () => {
    const res = await running();
    as(WHO.bob);
    await expect(h.end!(ev({ params: { id: res.plan.id }, body: { orgId: ORG, reason: "Selling" } }))).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.ann);
    const end = await h.end!(ev({ params: { id: res.plan.id }, body: { orgId: ORG, reason: "Missed twice" } }));
    await expect(h.end!(ev({ params: { id: res.plan.id }, body: { orgId: ORG, reason: "Again" } }))).rejects.toMatchObject({ statusCode: 409 });
    await approve(end.approval.id);
    expect(plan()).toMatchObject({ status: "ended", end_reason: "board", open_key: null });
    expect(installments().map((c) => c.due_date)).toEqual(["2027-01-10", "2027-01-10", "2027-01-10"]);
    expect((await books()).map((r) => r.ok)).toEqual([true, true]);
  });
});

describe("after a payment or a refund", () => {
  it("stamps paid off, and running again when money is given back", async () => {
    await running();
    const { syncPlansOfCharges } = await import("#core/server/utils/payment-plans");
    const ids = installments().map((c) => c.id);
    for (const c of installments()) Object.assign(c, { status: "paid", amount_paid: c.amount, amount_remaining: 0 });
    await syncPlansOfCharges(ORG, ids);
    expect(plan()).toMatchObject({ status: "paid_off", open_key: null });
    expect(cap.notices.at(-1)!.message).toBe("Your payment plan is paid off.");
    Object.assign(installments()[2]!, { status: "active", amount_paid: 0, amount_remaining: 150 });
    await syncPlansOfCharges(ORG, [ids[2]!]);
    expect(plan()).toMatchObject({ status: "active", ended_at: null, open_key: `${ORG}:${ID.memberBob}:${UNIT}` });
    expect(plan().notices.map((n: any) => n.kind)).toEqual(["paid_off", "reopened"]);
  });
});

describe("as the screens read it", () => {
  const mine = () => h.mine!(ev({ query: { orgId: ORG } }));

  it("my charges: what an asked plan holds, then each installment and the plan's state", async () => {
    await ask();
    let res = await mine();
    expect(res.plan_rules).toMatchObject({ ownersMayAsk: true, maxInstallments: 12 });
    expect(res.plans).toMatchObject([{ status: "asked", totalCents: 45000, state: null }]);
    expect(res.charges.find((c: any) => c.id === C.dues)).toMatchObject({ held_by_plan: true, on_its_way: false });
    expect(res.charges.find((c: any) => c.id === C.next).held_by_plan).toBeUndefined();
    await approve(plan().approval);
    as(WHO.bob);
    res = await mine();
    expect(res.plans[0]).toMatchObject({ status: "active", state: { state: "on_track", of: 3, next: { n: 1, due: "2027-02-01", cents: 15000 } } });
    expect(res.charges.find((c: any) => c.source === "plan")).toMatchObject({ plan_line: { of: 3 } });
  });

  it("the statement shows what moved, and the balance is unchanged", async () => {
    const statement = () => h.statement!(ev({ query: { orgId: ORG, memberId: ID.memberBob } }));
    const before = (await statement()).statement.closingCents;
    await running();
    as(WHO.bob);
    const after = (await statement()).statement;
    expect(after.lines.filter((l: any) => l.kind === "waived").map((l: any) => [l.label, l.amountCents])).toEqual([
      ["October dues: moved to payment plan", -30000],
      ["Roof assessment: moved to payment plan", -15000],
    ]);
    expect(after.closingCents).toBe(before);
  });

  it("a covered charge's own page says what moved to the plan, not canceled (7.3)", async () => {
    await running();
    as(WHO.bob);
    const detail = (id: string) => h.detail!(ev({ params: { id }, query: { orgId: ORG } }));
    // Nothing paid: closed, all of it moved.
    const dues = (await detail(C.dues)).charge;
    expect(dues).toMatchObject({ status: "canceled", moved_to_plan: 300 });
    expect(dues.metadata).toBeUndefined();
    // Part paid: what was paid stays, the rest moved.
    expect((await detail(C.roof)).charge).toMatchObject({ status: "paid", amount: 100, moved_to_plan: 150 });
    // Neither a plan's own payment nor a charge it never closed reads as moved.
    expect((await detail(C.next)).charge.moved_to_plan).toBeNull();
    expect((await detail(installments()[0]!.id)).charge.moved_to_plan).toBeNull();
  });

  it("a plan payment's fund part says which payment it is part of and the whole payment (7.3 walk)", async () => {
    await running();
    as(WHO.bob);
    const meta = (r: any) => (typeof r.metadata === "string" ? JSON.parse(r.metadata) : r.metadata);
    const first = installments().find((r) => meta(r)?.plan_line?.n === 1)!;
    // One payment in one line: nothing to add.
    expect((await h.detail!(ev({ params: { id: first.id }, query: { orgId: ORG } }))).charge.installment).toBeNull();
    // Billed in two parts (the Reserve fund's share of the same payment).
    const line = meta(first).plan_line;
    table("payment_requests").push({ ...first, id: uuid(), amount: "10.00", amount_remaining: "10.00", metadata: { plan_line: { ...line, k: 2, cents: 1000 } } });
    const whole = (Math.round(Number(first.amount) * 100) + 1000) / 100;
    const res = await h.detail!(ev({ params: { id: first.id }, query: { orgId: ORG } }));
    expect(res.charge.installment).toEqual({ n: 1, of: line.of, amount: whole });
    expect(res.charge.metadata).toBeUndefined();
    // A charge no plan billed has none.
    expect((await h.detail!(ev({ params: { id: C.next }, query: { orgId: ORG } }))).charge.installment).toBeNull();
  });
});

describe("autopay on a plan (§6)", () => {
  const set = (autopay: boolean) => h.autopay!(ev({ params: { id: plan().id }, body: { orgId: ORG, autopay } }));

  it("the plan's own member turns it on and off, asked or running; nobody else does", async () => {
    await ask();
    await expect(set(true)).resolves.toEqual({ autopay: true });
    expect(plan().autopay).toBe(true);
    for (const who of [WHO.ann, WHO.admin, WHO.other]) {
      as(who);
      await expect(set(false)).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(plan().autopay).toBe(true);
  });

  it("refused in the demo, and once the plan is over", async () => {
    await ask();
    fake.reset();
    lead.demo = true;
    await expect(set(true)).rejects.toMatchObject({ statusCode: 403 });
    lead.demo = false;
    plan().status = "rejected";
    await expect(set(true)).rejects.toMatchObject({ statusCode: 409 });
    expect(writes().filter((c) => c.collection === "payment_plans" && c.op === "updateItem").length).toBe(0);
  });

  it("the preview says the home's latest dues, for the limit warning", async () => {
    const res = await h.preview!(ev({ query: { orgId: ORG, unitId: UNIT, count: "3" } }));
    // February's dues are the latest billed day.
    expect(res.autopay.nextDuesCents).toBe(30000);
  });

  it("the approvals list says the most payments the board can change to", async () => {
    await ask();
    as(WHO.ann);
    const list = await h.approvals!(ev({ query: { orgId: ORG } }));
    expect(list.approvals.find((a: any) => a.kind === "plan").subject.maxCount).toBe(12);
  });
});
