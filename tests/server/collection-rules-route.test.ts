/**
 * PATCH /api/org/money/collection-rules (docs/spec-payments-desk.md §19.6):
 * the only writer of the late-fee rules. Admin only, refused while QuickBooks
 * leads, writes what changed and one audit line.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ORG, PERSONAS, ev, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (original) => ({ ...(await original<object>()), liveFieldsOf: (_c: string, f: string[]) => [...f] }));

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let patch: (e: any) => Promise<any>;
let get: (e: any) => Promise<any>;
const audit: any[] = [];

const db = (): Db => {
  const base = seed();
  Object.assign(base.hoa_organizations![0]!, { late_fee_enabled: false, late_fee_amount: "25.00", late_fee_kind: "flat", late_fee_repeat: "once", late_fee_cap: null, payment_grace_period_days: 15 });
  return { ...base, quickbooks_links: [] };
};
const call = (body: Record<string, unknown>) => patch(ev({ body: { orgId: ORG, ...body } }));
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));

beforeAll(async () => {
  fake = stubGlobals(state);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!state.who.admin) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, userId: state.who.userId };
  });
  vi.stubGlobal("writeAuditEntry", async (entry: any) => void audit.push(entry));
  vi.stubGlobal("ledgerActorFor", async () => ({ userId: state.who.userId, name: "Ada Min", email: "ada@example.test" }));
  patch = (await import("#core/server/api/org/money/collection-rules.patch")).default;
  get = (await import("#core/server/api/org/money/collection-rules.get")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  audit.length = 0;
  fake.reset();
});

describe("PATCH /api/org/money/collection-rules", () => {
  it.each(["fl_718", "fl_720"])("holds a %s community to Florida's order and late-fee ceiling", async (law) => {
    process.env.PAYMENT_OPTIONS = "1";
    try {
      state.db.hoa_organizations![0]!.governing_law = law;
      await expect(call({ allocation_order: "fees_last" })).rejects.toMatchObject({ statusCode: 422, data: { reason: "law_fixes_order" } });
      await expect(call({ late_fee_enabled: true, late_fee_amount: 40 })).rejects.toMatchObject({ statusCode: 422, data: { reason: "law_caps_late_fee" } });
      expect(writes()).toHaveLength(0);
      await expect(call({ allocation_order: "interest_first", late_fee_enabled: true, late_fee_kind: "greater_of", late_fee_percent: 5 })).resolves.toMatchObject({ late_fee_enabled: true });
    } finally {
      delete process.env.PAYMENT_OPTIONS;
    }
  });

  it("with PAYMENT_OPTIONS off, a Florida community keeps today's choices", async () => {
    state.db.hoa_organizations![0]!.governing_law = "fl_718";
    await expect(call({ allocation_order: "fees_last", late_fee_enabled: true, late_fee_amount: 40 })).resolves.toMatchObject({ allocation_order: "fees_last", late_fee_enabled: true });
  });

  it("is for admins: a board Treasurer and a resident get 403", async () => {
    for (const who of [PERSONAS.board, PERSONAS.owner]) {
      state.who = who;
      await expect(call({ late_fee_enabled: true })).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(writes()).toHaveLength(0);
  });

  it("writes only what changed, with one audit line naming each change", async () => {
    await expect(call({ late_fee_enabled: true, late_fee_amount: 25, payment_grace_period_days: 10 })).resolves.toMatchObject({ late_fee_enabled: true, late_fee_amount: 25, payment_grace_period_days: 10 });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.data).toEqual({ late_fee_enabled: true, payment_grace_period_days: 10, late_fee_history: expect.any(Array) });
    expect(audit).toHaveLength(1);
    expect(audit[0].summary).toBe("Late fees changed by Ada Min: late fees off → on, grace period 15 days → 10 days.");
  });

  it("keeps the late-fee settings of each day: the old ones before today, the new ones from today (4.12)", async () => {
    state.db.hoa_organizations![0]!.date_created = "2026-03-04T10:00:00Z";
    await call({ late_fee_enabled: true, late_fee_amount: 40 });
    const old = { enabled: false, kind: "flat", amount: 25, percent: null, repeat: "once", cap: null, graceDays: 15 };
    expect(writes()[0]!.data.late_fee_history).toEqual([{ from: "2026-03-04", ...old }, { from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), ...old, enabled: true, amount: 40 }]);
    fake.reset();
    // A second change the same day replaces that day's entry; one that leaves late fees as they were writes no history.
    await call({ late_fee_cap: 100 });
    const history = writes()[0]!.data.late_fee_history;
    expect(history).toHaveLength(2);
    expect(history[1]).toMatchObject({ amount: 40, cap: 100 });
    expect(history[1].from).toBe(writes()[0]!.data.late_fee_history[1].from);
    fake.reset();
    await call({ returned_payment_fee: 35 });
    expect(writes()[0]!.data).not.toHaveProperty("late_fee_history");
  });

  it("sets the returned payment fee in dollars, and empty turns it off", async () => {
    await expect(call({ returned_payment_fee: 35 })).resolves.toMatchObject({ returned_payment_fee: 35 });
    expect(writes()[0]!.data).toEqual({ returned_payment_fee: 35 });
    expect(audit[0].summary).toContain("returned payment fee none → $35.00");
    await expect(call({ returned_payment_fee: null })).resolves.toMatchObject({ returned_payment_fee: null });
  });

  it("writes and records nothing when nothing changed", async () => {
    await call({ late_fee_amount: 25 });
    expect(writes()).toHaveLength(0);
    expect(audit).toHaveLength(0);
  });

  it("refuses while QuickBooks leads", async () => {
    state.db.quickbooks_links!.push({ id: "q-1", organization: ORG, mode: "quickbooks_leads", status: "connected" });
    await expect(call({ late_fee_enabled: true })).rejects.toMatchObject({ statusCode: 409 });
    expect(writes()).toHaveLength(0);
  });

  it("refuses a field it does not own and a bad value", async () => {
    await expect(call({ books_start_date: "2027-01-01" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call({ allocation_order: "newest_first" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call({ late_fee_amount: -1 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call({ payment_grace_period_days: 1.5 })).rejects.toMatchObject({ statusCode: 400 });
  });

  describe("interest, the apply order and the presets (4.9a)", () => {
    it("applies the Florida condominium preset: one write, history appended once, one audit line", async () => {
      const r = await call({ preset: "fl_condo", late_fee_enabled: true });
      expect(r).toMatchObject({ late_fee_kind: "greater_of", late_fee_percent: 5, interest_enabled: true, interest_rate: 18, allocation_order: "interest_first", collection_rules_preset: "fl_condo", late_fee_enabled: true });
      expect(writes()).toHaveLength(1);
      const data = writes()[0]!.data;
      expect(data.interest_rate_history).toEqual([{ from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), rate: 18 }]);
      expect(data).not.toHaveProperty("payment_grace_period_days");
      expect(audit).toHaveLength(1);
      expect(audit[0].summary).toMatch(/^Collection rules changed by Ada Min: interest turned on at 18% a year, late fees off → on, fee type flat amount → the greater of, late fee percent none → 5%, apply payments to oldest first → interest, then late fees, then collection costs, then assessments, preset none → Florida condominium\.$/);

      // The same again changes nothing and appends nothing.
      fake.reset();
      audit.length = 0;
      await call({ preset: "fl_condo", late_fee_enabled: true });
      expect(writes()).toHaveLength(0);
      expect(audit).toHaveLength(0);
    });

    it("appends rate 0 when interest is turned off, and the new rate when it changes", async () => {
      Object.assign(state.db.hoa_organizations![0]!, { interest_enabled: true, interest_rate: 18, interest_rate_history: [{ from: "2026-01-01", rate: 18 }] });
      await call({ interest_rate: 10 });
      expect(writes()[0]!.data.interest_rate_history).toEqual([{ from: "2026-01-01", rate: 18 }, { from: expect.any(String), rate: 10 }]);
      expect(audit[0].summary).toBe("Collection rules changed by Ada Min: interest rate 18% → 10% a year.");
      fake.reset();
      await call({ interest_enabled: false });
      expect(writes()[0]!.data.interest_rate_history.at(-1)).toMatchObject({ rate: 0 });
    });

    it("refuses a rate over 18% (422) and interest with no rate (422)", async () => {
      await expect(call({ interest_enabled: true, interest_rate: 19 })).rejects.toMatchObject({ statusCode: 422 });
      await expect(call({ interest_enabled: true })).rejects.toMatchObject({ statusCode: 422 });
      expect(writes()).toHaveLength(0);
    });

    it("sets the apply order alone", async () => {
      await call({ allocation_order: "interest_first" });
      expect(writes()[0]!.data).toEqual({ allocation_order: "interest_first" });
    });
  });
});

describe("GET /api/org/money/collection-rules (4.6)", () => {
  it("answers every rule on file, the ones the HOA Admin policy cannot read included", async () => {
    Object.assign(state.db.hoa_organizations![0]!, { late_fee_kind: "greater_of", late_fee_percent: "5.00", interest_enabled: true, interest_rate: "18.00", allocation_order: "interest_first" });
    const out = await get(ev({ query: { orgId: ORG } }));
    expect(out).toMatchObject({ late_fee_kind: "greater_of", late_fee_percent: "5.00", interest_enabled: true, interest_rate: "18.00", allocation_order: "interest_first", payment_grace_period_days: 15 });
    expect(writes()).toHaveLength(0);
  });

  it("is for admins", async () => {
    state.who = PERSONAS.board;
    await expect(get(ev({ query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
  });
});
