import { describe, expect, it } from "vitest";
import { planAssessment, type AssessUnit } from "#core/shared/funds/assessment";

const unit = (unitId: string, members: Array<[string, number?]>, over: Partial<AssessUnit> = {}): AssessUnit => ({
  unitId,
  links: members.map(([member, pct], i) => ({ member, unit: unitId, ownership_percentage: pct ?? null, is_primary_unit: i === 0 })),
  ...over,
});
const one = [{ dueDate: "2027-01-01", share: 1 }];
const per = (r: ReturnType<typeof planAssessment>) => r.perUnit.map((p) => p.cents);

describe("planAssessment", () => {
  it("equal: same share per unit, the responsible owner pays, remainder to the first unit", () => {
    const r = planAssessment({ totalCents: 10000, splitMethod: "equal", coOwnerSplit: "primary", units: [unit("u1", [["a"], ["a2"]]), unit("u2", [["b"]]), unit("u3", [["c"]])], installments: one });
    expect(per(r)).toEqual([3334, 3333, 3333]);
    expect(r.charges.map((c) => [c.memberId, c.amountCents])).toEqual([
      ["a", 3334],
      ["b", 3333],
      ["c", 3333],
    ]);
    expect(r.totalCents).toBe(10000);
  });

  it("unit_rate: weighted by dues rate; a home with none is left out and listed", () => {
    const r = planAssessment({
      totalCents: 40000,
      splitMethod: "unit_rate",
      coOwnerSplit: "primary",
      units: [unit("u1", [["a"]], { duesRateCents: 30000 }), unit("u2", [["b"]], { duesRateCents: 10000 }), unit("u3", [["c"]])],
      installments: one,
    });
    expect(per(r)).toEqual([30000, 10000]);
    expect(r.noRateUnits).toEqual(["u3"]);
  });

  it("percent_interest: by percentage interest; ownership splits within the unit", () => {
    const r = planAssessment({
      totalCents: 100000,
      splitMethod: "percent_interest",
      coOwnerSplit: "ownership",
      units: [unit("u1", [["a", 50], ["a2", 50]], { percentageInterest: 60 }), unit("u2", [["b"]], { percentageInterest: 40 })],
      installments: one,
    });
    expect(per(r)).toEqual([60000, 40000]);
    expect(r.charges.map((c) => [c.memberId, c.amountCents])).toEqual([
      ["a", 30000],
      ["a2", 30000],
      ["b", 40000],
    ]);
  });

  it("percent_interest: a missing percentage interest refuses the run", () => {
    const r = planAssessment({ totalCents: 1000, splitMethod: "percent_interest", coOwnerSplit: "primary", units: [unit("u1", [["a"]], { percentageInterest: 90 }), unit("u2", [["b"]])], installments: one });
    expect(r.refused).toEqual({ reason: "no_weight", unitIds: ["u2"] });
    expect(r.charges).toEqual([]);
  });

  it("installments sum to each unit's share; cent remainders to the first installment", () => {
    const r = planAssessment({
      totalCents: 100000,
      splitMethod: "equal", coOwnerSplit: "primary",
      units: [unit("u1", [["a"]]), unit("u2", [["b"]]), unit("u3", [["c"]])],
      installments: [
        { dueDate: "2027-01-01", share: 1 },
        { dueDate: "2027-04-01", share: 1 },
        { dueDate: "2027-07-01", share: 1 },
      ],
    });
    expect(per(r)).toEqual([33334, 33333, 33333]);
    const a = r.charges.filter((c) => c.memberId === "a");
    expect(a.map((c) => [c.installment, c.dueDate, c.amountCents])).toEqual([
      [1, "2027-01-01", 11112],
      [2, "2027-04-01", 11111],
      [3, "2027-07-01", 11111],
    ]);
    for (const p of r.perUnit) expect(r.charges.filter((c) => c.unitId === p.unitId).reduce((s, c) => s + c.amountCents, 0)).toBe(p.cents);
    expect(r.charges.every((c) => Number.isInteger(c.amountCents) && c.installments === 3)).toBe(true);
  });

  it("total check: charges always sum to the total; unbillable units are listed, not charged", () => {
    const r = planAssessment({
      totalCents: 4000001,
      splitMethod: "unit_rate",
      coOwnerSplit: "primary",
      units: [unit("u1", [["a"]], { duesRateCents: 130 }), unit("u2", [["b"]], { duesRateCents: 70 }), unit("u3", [["c"]], { duesRateCents: 211 }), unit("empty", [])],
      installments: [
        { dueDate: "2027-01-01", share: 0.25 },
        { dueDate: "2027-02-01", share: 0.75 },
      ],
    });
    expect(r.totalCents).toBe(4000001);
    expect(r.unbilledUnits).toEqual(["empty"]);
    expect(r.perUnit.map((p) => p.unitId)).toEqual(["u1", "u2", "u3"]);
  });

  it("tenants are not billed", () => {
    const u: AssessUnit = { unitId: "u1", links: [{ member: "t", unit: "u1", member_type: "tenant" }, { member: "o", unit: "u1" }] };
    expect(planAssessment({ totalCents: 500, splitMethod: "equal", coOwnerSplit: "primary", units: [u], installments: one }).charges.map((c) => c.memberId)).toEqual(["o"]);
  });

  it("refuses a bad total or no installments", () => {
    expect(() => planAssessment({ totalCents: 0, splitMethod: "equal", coOwnerSplit: "primary", units: [], installments: one })).toThrow();
    expect(() => planAssessment({ totalCents: 10.5, splitMethod: "equal", coOwnerSplit: "primary", units: [], installments: one })).toThrow();
    expect(() => planAssessment({ totalCents: 100, splitMethod: "equal", coOwnerSplit: "primary", units: [], installments: [] })).toThrow();
  });
});
