/** What an option costs one owner (docs/spec-decision-track.md, slice 4): by weight when every unit has one, else equal. */
import { describe, expect, it } from "vitest";
import { costShareOf, costShareWords } from "#core/shared/decisions/cost-share";

const unit = (id: string, voting_weight: string | null = null, status = "active") => ({ id, unit_number: id, voting_weight, status });

describe("costShareOf", () => {
  it("splits equally across active units when no weights are defined", () => {
    const units = [unit("a"), unit("b"), unit("c"), unit("d"), unit("e", null, "inactive")];
    expect(costShareOf(units, ["a"])).toEqual({ fraction: 0.25, units: 1, of: 4, basis: "equal" });
    expect(costShareOf(units, ["a", "b"])?.fraction).toBe(0.5);
  });

  it("uses voting weights when every active unit has one, as shares of their total", () => {
    const units = [unit("a", "30"), unit("b", "20"), unit("c", "50")];
    expect(costShareOf(units, ["a"])).toMatchObject({ fraction: 0.3, basis: "weight" });
  });

  it("falls back to equal when only some units have a weight", () => {
    expect(costShareOf([unit("a", "30"), unit("b")], ["a"])).toMatchObject({ fraction: 0.5, basis: "equal" });
  });

  it("is null for someone who owns no active unit", () => {
    expect(costShareOf([unit("a")], [])).toBeNull();
    expect(costShareOf([unit("a", null, "inactive")], ["a"])).toBeNull();
  });
});

describe("costShareWords", () => {
  const one = { fraction: 1 / 28, units: 1, of: 28, basis: "equal" as const };
  it("says it is an estimate, and how", () => {
    expect(costShareWords({ cost: 18400, cost_note: "installed" }, one)).toEqual({
      amount: "Your unit's share: about $657",
      how: "Estimate, split equally between 28 units.",
    });
    expect(costShareWords({ cost: 1000, cost_note: null }, { fraction: 0.3, units: 2, of: 4, basis: "weight" })).toEqual({
      amount: "Your 2 units' share: about $300",
      how: "Estimate, by your units' voting weight.",
    });
  });

  it("does not divide a cost that is already per unit", () => {
    expect(costShareWords({ cost: 250, cost_note: "per unit, one-time" }, one)).toBeNull();
    expect(costShareWords({ cost: 250, cost_note: "each" }, { ...one, units: 2 })?.amount).toBe("Your 2 units' share: about $500");
  });

  it("divides a whole cost whose note says what each unit gets", () => {
    const two = { fraction: 2 / 28, units: 2, of: 28, basis: "equal" as const };
    for (const note of ["covers each unit's windows", "replaces every balcony, each unit’s railing", "each unit's deck"]) {
      expect(costShareWords({ cost: 28000, cost_note: note }, one)?.amount).toBe("Your unit's share: about $1,000");
      expect(costShareWords({ cost: 28000, cost_note: note }, two)?.amount).toBe("Your 2 units' share: about $2,000");
    }
    expect(costShareWords({ cost: 250, cost_note: "$250 per unit" }, two)?.amount).toBe("Your 2 units' share: about $500");
    expect(costShareWords({ cost: 250, cost_note: "each, paid in March" }, one)).toBeNull();
  });

  it("says nothing without a cost or an owner", () => {
    expect(costShareWords({ cost: null, cost_note: "to be quoted" }, one)).toBeNull();
    expect(costShareWords({ cost: 100, cost_note: null }, null)).toBeNull();
  });
});
