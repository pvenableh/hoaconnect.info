/**
 * core/shared/billing/split.ts (docs/spec-payments-desk.md §2): how much each
 * unit owes, who in it pays, and a unit's amount across funds. Whole cents,
 * largest remainder, so every level sums exactly to its parent.
 */
import { describe, it, expect } from "vitest";
import { fundShares, ownerShares, splitOf, unitAmounts, weightedShares, type SplitUnit } from "#core/shared/billing/split";
import type { BillableLink } from "#core/shared/billing/engine";

const link = (member: string, unit: string, over: Partial<BillableLink> = {}): BillableLink => ({ member, unit, ...over });
const unit = (id: string, label: string, over: Partial<SplitUnit> = {}): SplitUnit => ({
  unitId: id,
  label,
  duesRateCents: null,
  weight: null,
  links: [link(`m-${id}`, id)],
  ...over,
});
const amounts = (r: ReturnType<typeof unitAmounts>) => ("amounts" in r ? Object.fromEntries(r.amounts) : r);

describe("splitOf", () => {
  it("reads an old row from amount_source for both answers", () => {
    expect(splitOf({ amount_source: "fixed" })).toEqual({ method: "equal", coOwner: "primary", legacy: true });
    expect(splitOf({ amount_source: "per_unit_rate" })).toEqual({ method: "unit_rate", coOwner: "primary", legacy: true });
    // The new column's default must not outrank the old name.
    expect(splitOf({ amount_source: "ownership_pct", co_owner_split: "primary" })).toEqual({ method: "equal", coOwner: "ownership", legacy: true });
    expect(splitOf({})).toEqual({ method: "equal", coOwner: "primary", legacy: true });
  });

  it("reads a rewritten row from the new fields", () => {
    expect(splitOf({ split_method: "percent_interest", co_owner_split: "ownership", amount_source: "fixed" })).toEqual({ method: "percent_interest", coOwner: "ownership", legacy: false });
  });
});

describe("unitAmounts", () => {
  it("equal: the amount for every unit, whatever the cadence", () => {
    const units = [unit("a", "1"), unit("b", "2")];
    expect(amounts(unitAmounts("equal", 32000, units, 3))).toEqual({ a: 32000, b: 32000 });
  });

  it("unit_rate: the monthly rate times the months, skipping a unit with none", () => {
    const units = [unit("a", "1", { duesRateCents: 32050 }), unit("b", "2")];
    for (const months of [1, 3, 6, 12]) {
      const r = unitAmounts("unit_rate", 0, units, months);
      expect(amounts(r)).toEqual({ a: 32050 * months });
      expect("skipped" in r && r.skipped).toEqual([{ reason: "no_rate", unitIds: ["b"] }]);
    }
  });

  it("percent_interest: the total by interest, ties to the first label in natural order", () => {
    const units = [unit("b", "10", { weight: 1 }), unit("a", "2", { weight: 1 }), unit("c", "11", { weight: 1 })];
    expect(amounts(unitAmounts("percent_interest", 100, units, 1))).toEqual({ a: 34, b: 33, c: 33 });
  });

  it("percent_interest: refuses the run when a billed unit has no interest", () => {
    const r = unitAmounts("percent_interest", 100, [unit("a", "1", { weight: 50 }), unit("b", "2")], 1);
    expect(r).toEqual({ refused: { reason: "no_weight", unitIds: ["b"] } });
  });

  it("never bills a unit with no owner, and does not weigh it", () => {
    const tenant = unit("t", "3", { links: [link("m", "t", { member_type: "tenant" })] });
    const r = unitAmounts("percent_interest", 100, [unit("a", "1", { weight: 50 }), tenant], 1);
    expect(amounts(r)).toEqual({ a: 100 });
    expect("skipped" in r && r.skipped).toEqual([{ reason: "no_owner", unitIds: ["t"] }]);
  });
});

describe("ownerShares", () => {
  const two = [link("b", "u", { is_primary_unit: false, ownership_percentage: 75 }), link("a", "u", { is_primary_unit: true, ownership_percentage: 25 })];

  it("primary: the responsible owner pays it all", () => {
    expect(ownerShares(1001, two, "primary")).toEqual([{ memberId: "a", cents: 1001 }]);
  });

  it("ownership: by percentage, to the cent; equal when one is missing", () => {
    expect(ownerShares(1001, two, "ownership")).toEqual([{ memberId: "a", cents: 250 }, { memberId: "b", cents: 751 }]);
    expect(ownerShares(1001, [two[0]!, link("a", "u")], "ownership").map((s) => s.cents)).toEqual([501, 500]);
  });

  it("bills no tenant", () => {
    expect(ownerShares(100, [link("t", "u", { member_type: "tenant" })], "primary")).toEqual([]);
  });
});

describe("fundShares and weightedShares", () => {
  it("cut a unit's amount by basis points and always sum to it", () => {
    expect(fundShares(32000, [{ fundId: "op", bps: 8000 }, { fundId: "res", bps: 2000 }])).toEqual([25600, 6400]);
    for (const total of [1, 99, 32001, 100003]) {
      const cut = fundShares(total, [{ fundId: "a", bps: 3333 }, { fundId: "b", bps: 3333 }, { fundId: "c", bps: 3334 }]);
      expect(cut.reduce((s, c) => s + c, 0)).toBe(total);
    }
  });

  it("splits equally when no weight is positive", () => {
    expect(weightedShares(10, [0, 0, 0])).toEqual([4, 3, 3]);
  });
});
