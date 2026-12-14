/**
 * A charge a payment plan closed, as its own page reads it (7.3): what moved,
 * from the plan's `moved` line, or for one closed with nothing paid what it
 * still read as owed. docs/spec-payment-plans.md §3.5, §8.1.
 */
import { describe, it, expect } from "vitest";
import { isMovedToPlan, movedToPlanCents, planInstallmentOf, planOfMeta } from "#core/shared/billing/charge-detail";

describe("movedToPlanCents", () => {
  const plans = [{ id: "p1", moved: [{ charge: "a", cents: 30000 }, { charge: "b", cents: 15000 }] }];

  it("reads the plan's line for each charge that names the plan", () => {
    const rows = [
      { id: "a", status: "canceled", metadata: { plan: "p1" }, amount: 300, amount_remaining: 300 },
      { id: "b", status: "paid", metadata: JSON.stringify({ plan: "p1" }), amount: 100, amount_remaining: 0 },
      { id: "c", status: "active", metadata: null, amount: 300, amount_remaining: 300 },
    ];
    expect([...movedToPlanCents(rows, plans)]).toEqual([["a", 30000], ["b", 15000]]);
  });

  it("falls back to what a canceled charge owed when the plan is not read", () => {
    expect([...movedToPlanCents([{ id: "a", status: "canceled", metadata: { plan: "p9" }, amount: 25, amount_remaining: 25 }], [])]).toEqual([["a", 2500]]);
    expect(movedToPlanCents([{ id: "b", status: "paid", metadata: { plan: "p9" }, amount: 100 }], []).size).toBe(0);
  });

  it("knows a closed charge from a waived one", () => {
    expect(isMovedToPlan({ status: "canceled", moved_to_plan: 300 })).toBe(true);
    expect(isMovedToPlan({ status: "canceled", moved_to_plan: null })).toBe(false);
    expect(isMovedToPlan({ status: "paid", moved_to_plan: 150 })).toBe(false);
    expect(planOfMeta("not json")).toBeNull();
  });
});

describe("planInstallmentOf (7.3 walk)", () => {
  const line = (id: string, n: number, k: number, cents: number) => ({ id, source: "plan", source_id: "p1", amount: cents / 100, metadata: { plan_line: { n, of: 6, k, cents } } });
  const rows = [line("o6", 6, 1, 6816), line("r6", 6, 2, 3794), line("o5", 5, 1, 13733), line("r5", 5, 2, 6873)];

  it("a fund's part of a payment gives the whole payment, by its number", () => {
    expect(planInstallmentOf(rows[0]!, rows)).toEqual({ n: 6, of: 6, amount: 106.1 });
    expect(planInstallmentOf(rows[3]!, rows)).toEqual({ n: 5, of: 6, amount: 206.06 });
  });
  it("none for a payment billed in one line, or a charge no plan billed", () => {
    const one = line("x", 1, 1, 20606);
    expect(planInstallmentOf(one, [one])).toBeNull();
    expect(planInstallmentOf({ id: "d", source: "manual", source_id: null }, rows)).toBeNull();
  });
});
