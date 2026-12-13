/**
 * The fees and interest that will post (docs/spec-payments-desk.md §19.7,
 * §19.8, §14 for 4.9a): the list is what the worker's plan posts tomorrow;
 * Skip stamps the parent and the plan then posts nothing for it. Interest
 * up to the day (interest-to-date.ts) posts once, then is priced.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { planFeesAndInterest, interestAllocationsOf } from "#core/shared/billing/collection-rules";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/billing-access", () => ({
  requireReceivablesReadFrom: async () => {
    if (!state.who.admin && !state.who.office) throw Object.assign(new Error("Board, admin or billing access required"), { statusCode: 403 });
    return { canRead: true, canRecord: true };
  },
}));

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let list: (e: any) => Promise<any>;
let skip: (e: any) => Promise<any>;
let toDate: typeof import("#core/server/utils/interest-to-date").interestToDate;
const audit: any[] = [];

const DUES = uuid(501);
const FUND = uuid(502);
const db = (): Db => {
  const base = seed();
  Object.assign(base.hoa_organizations![0]!, {
    late_fee_enabled: true,
    late_fee_amount: 25,
    late_fee_kind: "greater_of",
    late_fee_percent: 5,
    late_fee_repeat: "once",
    late_fee_cap: null,
    payment_grace_period_days: 15,
    interest_enabled: true,
    interest_rate: 18,
    interest_rate_history: [{ from: "2026-01-01", rate: 18 }],
    allocation_order: "interest_first",
  });
  return {
    ...base,
    quickbooks_links: [],
    hoa_units: [{ id: uuid(503), organization: ORG, unit_number: "4B" }],
    finance_funds: [{ id: FUND, organization: ORG, kind: "operating", status: "active", date_created: "2026-01-01T00:00:00Z" }],
    payment_requests: [
      { id: DUES, organization: ORG, member: ID.memberBob, unit: uuid(503), request_type: "monthly_dues", status: "overdue", title: "Monthly dues — November 2026", amount: 400, amount_paid: 0, amount_remaining: 400, due_date: "2026-11-01", source: "schedule", metadata: null, fund: FUND },
    ],
    payment_allocations: [],
    payment_transactions: [],
    opening_adjustments: [],
  };
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T15:00:00Z"));
  fake = stubGlobals(state);
  const graphql = await import("#core/server/utils/directus-graphql");
  vi.stubGlobal("readItemsBatch", graphql.readItemsBatchRest);
  vi.stubGlobal("orgMembersSpec", (orgId: string) => ({ collection: "hoa_members", filter: { organization: { _eq: orgId } }, fields: ["id", "user", "status"], limit: -1 }));
  vi.stubGlobal("seatsOfMembers", () => []);
  vi.stubGlobal("orgHatsFrom", async () => ({ userId: state.who.userId, isAdmin: !!state.who.admin, offices: state.who.office ? [state.who.office] : [] }));
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireMoneyBill", async () => {
    if (!state.who.admin && state.who.office !== "treasurer") throw Object.assign(new Error("Bill only"), { statusCode: 403 });
    return { userId: state.who.userId, isAdmin: !!state.who.admin };
  });
  vi.stubGlobal("writeAuditEntry", async (entry: any) => void audit.push(entry));
  vi.stubGlobal("ledgerActorFor", async () => ({ userId: state.who.userId, name: "Ada Min", email: "ada@example.test" }));
  list = (await import("#core/server/api/org/money/will-post/index.get")).default;
  skip = (await import("#core/server/api/org/money/will-post/skip.post")).default;
  toDate = (await import("#core/server/utils/interest-to-date")).interestToDate;
});

afterAll(() => vi.useRealTimers());

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  audit.length = 0;
  fake.reset();
});

const get = () => list(ev({ query: { orgId: ORG } }));
const doSkip = (body: Record<string, unknown>) => skip(ev({ body: { orgId: ORG, parentId: DUES, ...body } }));

describe("GET /api/org/money/will-post", () => {
  it("lists tomorrow's late fee and interest: what the worker's plan posts", async () => {
    const r = await get();
    expect(r.asOf).toBe("2026-12-13");
    expect(r.rows.map((x: any) => [x.kind, x.cents, x.period, x.name, x.unit])).toEqual([
      // Greater of $25 or 5% of $400 ($20).
      ["interest", Math.floor((29 * 40000 * 1800 + 1_825_000) / 3_650_000), "2026-11", "Bob Diaz", "4B"],
      ["late_fee", 2500, "once", "Bob Diaz", "4B"],
    ]);
    expect(r.rows[0].label).toBe("Interest $5.72 on Monthly dues — November 2026, Nov 2–30");
    expect(r.canSkip).toBe(true);

    // The worker's dry run for tomorrow, from the same rows.
    const plan = planFeesAndInterest({
      org: state.db.hoa_organizations![0]!,
      charges: state.db.payment_requests!.map((c) => ({ ...c, member: ID.memberBob })),
      allocations: interestAllocationsOf(state.db.payment_allocations!),
      asOf: "2026-12-13",
    });
    expect(r.rows.filter((x: any) => x.kind === "late_fee").map((x: any) => [x.parentId, x.cents])).toEqual(plan.lateFees.map((d) => [d.charge, Math.round(d.amount * 100)]));
    expect(r.rows.filter((x: any) => x.kind === "interest").map((x: any) => [x.parentId, x.cents])).toEqual(plan.interest.map((d) => [d.parent, d.cents]));
    expect(fake.calls.filter((c) => !c.op.startsWith("read"))).toHaveLength(0);
  });

  it("leaves out a home a paid-ahead list holds, as the worker does (PB.A)", async () => {
    const list = (hold: boolean) => (state.db.money_approvals = [{ id: uuid(505), organization: ORG, lines: { paidAhead: true, hold, items: [] } }]);
    state.db.opening_adjustments = [{ id: uuid(504), organization: ORG, kind: "owner", status: "proposed", amount: -400, member: ID.memberBob, unit: uuid(503), approval: uuid(505) }];
    list(true);
    expect((await get()).rows).toEqual([]);
    // With the switch off the worker posts them, so they are listed.
    list(false);
    expect((await get()).rows).toHaveLength(2);
  });

  it("is for the desk's readers: an owner gets 403", async () => {
    state.who = PERSONAS.owner;
    await expect(get()).rejects.toMatchObject({ statusCode: 403 });
  });

  it("is empty while QuickBooks leads", async () => {
    state.db.quickbooks_links!.push({ id: "q-1", organization: ORG, mode: "quickbooks_leads", status: "connected" });
    await expect(get()).resolves.toMatchObject({ rows: [], quickbooksLeads: true });
  });
});

describe("POST /api/org/money/will-post/skip", () => {
  it("stamps the parent once, writes a ledger line, and the plan then skips it", async () => {
    await expect(doSkip({ kind: "late_fee", period: "once", cents: 2500 })).resolves.toEqual({ skipped: true, replayed: false });
    const meta = state.db.payment_requests![0]!.metadata;
    expect(meta.fee_skips).toEqual([expect.objectContaining({ kind: "late_fee", period: "once", by: ID.userAdmin })]);
    expect(audit[0].summary).toBe("Late fee of $25.00 on Monthly dues — November 2026 for Bob Diaz skipped by Ada Min.");
    expect((await get()).rows.map((x: any) => x.kind)).toEqual(["interest"]);

    await expect(doSkip({ kind: "late_fee", period: "once" })).resolves.toEqual({ skipped: true, replayed: true });
    expect(state.db.payment_requests![0]!.metadata.fee_skips).toHaveLength(1);

    await doSkip({ kind: "interest", period: "2026-11" });
    expect((await get()).rows).toEqual([]);
  });

  it("is money:bill: a treasurer may, an owner may not", async () => {
    state.who = PERSONAS.owner;
    await expect(doSkip({ kind: "late_fee", period: "once" })).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.board;
    await expect(doSkip({ kind: "late_fee", period: "once" })).resolves.toMatchObject({ skipped: true });
  });

  it("refuses a bad period, interest by 'once', and while QuickBooks leads", async () => {
    await expect(doSkip({ kind: "late_fee", period: "Nov" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(doSkip({ kind: "interest", period: "once" })).rejects.toMatchObject({ statusCode: 400 });
    state.db.quickbooks_links!.push({ id: "q-1", organization: ORG, mode: "quickbooks_leads", status: "connected" });
    await expect(doSkip({ kind: "late_fee", period: "once" })).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("interest up to the day (before a quote or an intent)", () => {
  it("posts the household's interest through today once, and adds it to the ids priced", async () => {
    const first = await toDate(ORG, ID.memberBob, [DUES], "2026-12-12");
    const lines = state.db.payment_requests!.filter((c) => c.request_type === "interest");
    expect(lines.map((l) => [l.dedupe_key, l.period_start, l.period_end, l.source, l.source_id, l.fund, l.due_date])).toEqual([
      ["interest:" + DUES + ":2026-11", "2026-11-02", "2026-11-30", "interest", DUES, FUND, "2026-12-12"],
      ["interest:" + DUES + ":to:2026-12-12", "2026-12-01", "2026-12-12", "interest", DUES, FUND, "2026-12-12"],
    ]);
    expect(first.posted).toHaveLength(2);
    expect(first.chargeIds).toEqual([DUES, ...first.posted]);

    // A replay posts nothing and still prices the lines.
    const again = await toDate(ORG, ID.memberBob, [DUES], "2026-12-12");
    expect(again.posted).toEqual([]);
    expect(state.db.payment_requests!.filter((c) => c.request_type === "interest")).toHaveLength(2);
    expect(new Set(again.chargeIds)).toEqual(new Set(first.chargeIds));
  });

  it("reads nothing more and changes nothing with interest off", async () => {
    state.db.hoa_organizations![0]!.interest_enabled = false;
    await expect(toDate(ORG, ID.memberBob, [DUES], "2026-12-12")).resolves.toEqual({ chargeIds: [DUES], posted: [] });
    expect(fake.calls).toHaveLength(1);
  });
});

describe("charges autopay holds", () => {
  const method = { id: uuid(510), organization: ORG, member: ID.memberBob, is_autopay: true, status: "active", autopay_scope: "dues", autopay_ceiling: null, autopay_authorized_at: "2026-10-01T00:00:00Z" };
  const noticed = (runOn: string, kind = "ten_day") => {
    state.db.payment_requests![0]!.metadata = { autopay_notices: [{ member: ID.memberBob, kind, runOn, amountCents: 41200, charges: [DUES], sentOn: "2026-12-10" }] };
  };

  it("leaves out a charge a stored notice holds for a run to come", async () => {
    state.db.payment_methods = [method];
    noticed("2026-12-20");
    expect((await get()).rows).toEqual([]);
  });

  it("marks what autopay may take or hold, where only Stripe knows", async () => {
    state.db.payment_methods = [method];
    expect((await get()).rows.map((x: any) => [x.kind, x.mayBeHeld])).toEqual([["interest", true], ["late_fee", true]]);
  });

  it("lists them plainly with no autopay, a method not authorized, or a run that stopped", async () => {
    const plain = async () => (await get()).rows.map((x: any) => [x.kind, x.mayBeHeld]);
    const both = [["interest", undefined], ["late_fee", undefined]];
    noticed("2026-12-20");
    expect(await plain()).toEqual(both);
    state.db.payment_methods = [{ ...method, autopay_authorized_at: null }];
    expect(await plain()).toEqual(both);
    state.db.payment_methods = [method];
    noticed("2026-11-01", "failed_stop");
    expect(await plain()).toEqual(both);
  });
});
