/**
 * The billing worker's payment plans (docs/spec-payment-plans.md §4, §5.5,
 * §7, §12): held while asked, sold homes, paid off, running again, late.
 */
import { describe, it, expect } from "vitest";
import { runPlanPass, type PlanPassInput, type PlanPassDeps } from "../../scripts/lib/plan-pass";
import { planRowOf } from "../../core/shared/billing/payment-plan-run";

const NOW = "2027-04-01T11:00:00Z";

const plan = (over: Record<string, unknown> = {}) =>
  planRowOf({
    id: "p1", organization: "org", member: "ben", member_name: "Ben Ode", unit: "u1", status: "active", open_key: "org:ben:u1",
    total_cents: 30000, installments: [], covered: ["c1"], notices: [], date_created: "2027-01-10T09:00:00Z", autopay: true, ...over,
  });
const inst = (n: number, due: string, left = 100, over: Record<string, unknown> = {}) => ({
  id: `p1-${n}`, source: "plan", source_id: "p1", member: "ben", unit: "u1", request_type: "monthly_dues" as const,
  status: left ? "active" : "paid", amount: 100, amount_remaining: left, due_date: due, metadata: { plan_line: { n, of: 3, k: 1 } }, ...over,
});

function run(over: Partial<PlanPassInput> = {}) {
  const calls = { plan: [] as any[], charge: [] as any[], superseded: [] as string[], owner: [] as any[], treasurer: [] as string[], board: [] as string[] };
  const deps: PlanPassDeps = {
    patchPlan: async (id, p) => void calls.plan.push([id, p]),
    patchCharge: async (id, p) => void calls.charge.push([id, p]),
    supersede: async (id) => void calls.superseded.push(id),
    tellOwner: async (m, n) => calls.owner.push([m, n]),
    tellTreasurer: async (_s, m) => calls.treasurer.push(m),
    tellBoard: async (_s, m) => calls.board.push(m),
    log: () => {},
  };
  const input: PlanPassInput = {
    plans: [plan()],
    charges: [inst(1, "2027-02-01", 0), inst(2, "2027-03-01"), inst(3, "2027-05-01")],
    links: [{ member_id: "ben", unit_id: "u1", member_type: "owner", end_date: null }],
    members: new Map([["ben", { status: "active" }]]),
    units: new Map([["u1", "12"]]),
    deciding: new Set(),
    today: "2027-04-01",
    now: NOW,
    graceDays: 15,
    onTheirWay: new Set(),
    dryRun: false,
    ...over,
  };
  return runPlanPass(input, deps).then((result) => ({ result, calls, input }));
}

describe("an asked plan", () => {
  const asked = plan({ status: "asked" });

  it("holds what it covers while an approval is open", async () => {
    const { result, calls } = await run({ plans: [asked], deciding: new Set(["p1"]) });
    expect([...result.held]).toEqual(["c1"]);
    expect(calls.plan).toEqual([]);
  });

  it("is withdrawn, the hold with it, when the home was sold or nothing is deciding it", async () => {
    const sold = await run({ plans: [asked], deciding: new Set(["p1"]), links: [{ member_id: "ben", unit_id: "u1", member_type: "owner", end_date: "2027-03-15" }] });
    expect(sold.calls.plan[0]).toEqual(["p1", { status: "withdrawn", open_key: null, ended_at: NOW }]);
    expect(sold.result.held.size).toBe(0);
    expect(sold.calls.superseded).toEqual(["p1"]);
    expect(sold.calls.board).toHaveLength(1);
    const orphan = await run({ plans: [asked] });
    expect(orphan.calls.plan[0]![1].status).toBe("withdrawn");
  });

  it("is left alone for an hour while its approval is still being opened", async () => {
    const { result, calls } = await run({ plans: [plan({ status: "asked", date_created: "2027-04-01T10:30:00Z" })] });
    expect(calls.plan).toEqual([]);
    expect(result.held.size).toBe(1);
  });
});

describe("a sold home", () => {
  it("ends the plan: the rest is due on the last day owned, and the board is told", async () => {
    const { calls, result, input } = await run({ links: [{ member_id: "ben", unit_id: "u1", member_type: "owner", end_date: "2027-03-15" }] });
    expect(calls.charge).toEqual([["p1-3", { due_date: "2027-03-15" }]]);
    expect(input.charges[2]!.due_date).toBe("2027-03-15");
    expect(calls.plan[0]![1]).toMatchObject({ status: "ended", end_reason: "sold", open_key: null });
    expect(calls.board[0]).toContain("$200.00");
    expect(result.plansOnAutopay).toEqual([]);
  });

  it("ends it too when the member was removed", async () => {
    const { calls } = await run({ members: new Map([["ben", { status: "archived" }]]) });
    expect(calls.plan[0]![1].end_reason).toBe("sold");
  });
});

describe("late, paid off and running again", () => {
  it("tells the owner and the treasurer of a late payment once", async () => {
    const first = await run();
    expect(first.calls.plan[0]![1]).toMatchObject({ late_since: "2027-03-01" });
    expect(first.calls.owner[0]![1]).toMatchObject({ notice: "payment_failed", message: "Payment 2 of your plan was due Mar 1, 2027. Pay $100.00 to keep it on track." });
    expect(first.calls.treasurer).toHaveLength(1);
    expect(first.result.plansOnAutopay).toEqual(["p1"]);
    const told = await run({ plans: [plan({ late_since: "2027-03-01", notices: first.calls.plan[0]![1].notices })] });
    expect(told.calls.owner).toEqual([]);
    expect(told.calls.plan).toEqual([]);
  });

  it("does not call a payment late while the bank clears it", async () => {
    const { calls } = await run({ onTheirWay: new Set(["p1-2"]) });
    expect(calls.owner).toEqual([]);
  });

  it("stamps paid off, waived lines and all", async () => {
    const { calls } = await run({ charges: [inst(1, "2027-02-01", 0), inst(2, "2027-03-01", 100, { status: "canceled" })] });
    expect(calls.plan[0]![1]).toMatchObject({ status: "paid_off", open_key: null });
    expect(calls.owner[0]![1].message).toBe("Your payment plan is paid off.");
  });

  it("runs again when a refund reopens a paid-off plan", async () => {
    const { calls, result } = await run({ plans: [plan({ status: "paid_off", open_key: null })], charges: [inst(1, "2027-02-01", 0), inst(2, "2027-05-01")] });
    expect(calls.plan[0]![1]).toMatchObject({ status: "active", open_key: "org:ben:u1" });
    expect(calls.owner[0]![1].subject).toBe("Your payment plan is running again");
    expect(result.plansOnAutopay).toEqual(["p1"]);
  });

  it("tells nobody on a dry run", async () => {
    const { calls } = await run({ dryRun: true });
    expect(calls.owner).toEqual([]);
  });
});
