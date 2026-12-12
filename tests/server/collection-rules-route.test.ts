/**
 * PATCH /api/org/money/collection-rules (docs/spec-payments-desk.md §19.6):
 * the only writer of the late-fee rules. Admin only, refused while QuickBooks
 * leads, writes what changed and one audit line.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ORG, PERSONAS, ev, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let patch: (e: any) => Promise<any>;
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
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  audit.length = 0;
  fake.reset();
});

describe("PATCH /api/org/money/collection-rules", () => {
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
    expect(writes()[0]!.data).toEqual({ late_fee_enabled: true, payment_grace_period_days: 10 });
    expect(audit).toHaveLength(1);
    expect(audit[0].summary).toBe("Late fees changed by Ada Min: late fees off → on, grace period 15 days → 10 days.");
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
    await expect(call({ allocation_order: "fees_last" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call({ late_fee_amount: -1 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call({ payment_grace_period_days: 1.5 })).rejects.toMatchObject({ statusCode: 400 });
  });
});
