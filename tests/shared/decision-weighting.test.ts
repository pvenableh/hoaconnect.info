import { describe, expect, it } from "vitest";
import {
  chooseWeighting,
  eligibleRowsFrom,
  eligibleTotals,
  formatInterest,
  isValidVotingWeight,
  parseDecimal,
  tallyBallot,
  weightingRefusalSentence,
  weightingSentence,
  votingWeightInput,
  weightsStatus,
} from "#core/shared/decisions/weighting";
import type { WeightedUnitRow } from "#core/shared/decisions/records";

const unit = (id: string, voting_weight: WeightedUnitRow["voting_weight"] = null, status: WeightedUnitRow["status"] = "active"): WeightedUnitRow => ({
  id,
  unit_number: id.toUpperCase(),
  status,
  voting_weight,
});

describe("chooseWeighting", () => {
  it("no unit weighted: one vote per unit, every unit weighs 1", () => {
    const choice = chooseWeighting([unit("a"), unit("b"), unit("c")]);
    expect(choice).toMatchObject({ ok: true, weighting: "unit", eligibleUnits: 3, eligibleWeight: 3, totalIsNot100: false });
    if (choice.ok) expect(choice.entries.map((e) => e.weight)).toEqual([1, 1, 1]);
  });

  it("every unit weighted: percentage weighting, each unit its voting_weight", () => {
    const choice = chooseWeighting([unit("a", "50.0000"), unit("b", 30), unit("c", "20")]);
    expect(choice).toMatchObject({ ok: true, weighting: "percentage", eligibleUnits: 3, eligibleWeight: 100, totalIsNot100: false });
    if (choice.ok) expect(choice.entries).toEqual([
      { unit: "a", unitNumber: "A", weight: 50 },
      { unit: "b", unitNumber: "B", weight: 30 },
      { unit: "c", unitNumber: "C", weight: 20 },
    ]);
  });

  it("some weighted and some not: refused, naming the units without a weight", () => {
    const choice = chooseWeighting([unit("a", 50), unit("b"), unit("c", 25), unit("d", "")]);
    expect(choice).toEqual({ ok: false, reason: "partial", units: [{ id: "b", unitNumber: "B" }, { id: "d", unitNumber: "D" }] });
    if (!choice.ok) {
      expect(weightingRefusalSentence(choice)).toBe(
        "Some units have a voting weight and 2 do not: B and D. Fill them in, or clear every weight to give each unit one vote."
      );
    }
  });

  it("refuses a stored weight out of range or unreadable", () => {
    const choice = chooseWeighting([unit("a", 0), unit("b", 101), unit("c", "lots"), unit("d", 50)]);
    expect(choice).toMatchObject({ ok: false, reason: "invalid" });
    if (!choice.ok) {
      expect(choice.units.map((u) => u.id)).toEqual(["a", "b", "c"]);
      expect(weightingRefusalSentence(choice)).toBe("3 units have voting weights outside 0–100%: A, B and C.");
    }
  });

  it("leaves inactive and archived units off; a unit read without status counts", () => {
    const choice = chooseWeighting([unit("a"), unit("b", null, "inactive"), unit("c", null, "archived"), unit("d", null, null)]);
    expect(choice).toMatchObject({ ok: true, eligibleUnits: 2 });
    if (choice.ok) expect(choice.entries.map((e) => e.unit)).toEqual(["a", "d"]);
  });

  it("an inactive unit's missing weight does not block a weighted ballot", () => {
    const choice = chooseWeighting([unit("a", 60), unit("b", 40), unit("c", null, "inactive")]);
    expect(choice).toMatchObject({ ok: true, weighting: "percentage", eligibleWeight: 100 });
  });

  it("a total that is not 100 is allowed and said: 28 units of 3.5714%", () => {
    const units = Array.from({ length: 28 }, (_, i) => unit(`u${i}`, "3.5714"));
    const choice = chooseWeighting(units);
    expect(choice).toMatchObject({ ok: true, weighting: "percentage", eligibleUnits: 28, eligibleWeight: 99.9992, totalIsNot100: true });
    if (choice.ok) expect(weightingSentence(choice.weighting, choice.eligibleWeight)).toBe("Weighted by percentage interest, total 99.9992%");
  });

  it("no units at all is unit weighting over nothing", () => {
    expect(chooseWeighting([])).toMatchObject({ ok: true, weighting: "unit", eligibleUnits: 0, eligibleWeight: 0 });
  });
});

describe("words and values", () => {
  it("says the weighting", () => {
    expect(weightingSentence("unit", 28)).toBe("One vote per unit");
    expect(weightingSentence("percentage", 100)).toBe("Weighted by percentage interest, total 100.0000%");
  });

  it("formats interest with four places", () => {
    expect(formatInterest(99.98)).toBe("99.9800%");
    expect(formatInterest(3.57142)).toBe("3.5714%");
  });

  it("checks a voting weight: 0 < w ≤ 100, four places", () => {
    expect(isValidVotingWeight(3.5714)).toBe(true);
    expect(isValidVotingWeight(100)).toBe(true);
    expect(isValidVotingWeight(0)).toBe(false);
    expect(isValidVotingWeight(-1)).toBe(false);
    expect(isValidVotingWeight(100.0001)).toBe(false);
    expect(isValidVotingWeight(3.57142)).toBe(false);
  });

  it("reads Directus decimals", () => {
    expect(parseDecimal("3.5714")).toBe(3.5714);
    expect(parseDecimal(2)).toBe(2);
    expect(parseDecimal(null)).toBeNull();
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("x")).toBeNull();
  });
});

describe("frozen weights", () => {
  const options = [
    { key: "o1", label: "Keep" },
    { key: "o2", label: "Replace" },
  ];

  it("the eligibility rows are copies: editing a unit afterwards changes nothing", () => {
    const units = [unit("a", 60), unit("b", 40)];
    const choice = chooseWeighting(units);
    if (!choice.ok) throw new Error("expected a weighting");
    const rows = eligibleRowsFrom(choice.entries, { poll: "p", organization: "org" });
    units[0]!.voting_weight = 10;
    units[1]!.unit_number = "renamed";
    expect(rows).toEqual([
      { poll: "p", organization: "org", unit: "a", unit_number: "A", weight: 60 },
      { poll: "p", organization: "org", unit: "b", unit_number: "B", weight: 40 },
    ]);
    expect(eligibleTotals(rows)).toEqual({ units: 2, weight: 100 });
  });

  it("the tally reads the frozen weights, never the unit's current one", () => {
    const frozen = [
      { unit: "a", weight: "60.0000" },
      { unit: "b", weight: "25.0000" },
      { unit: "c", weight: "15.0000" },
    ];
    const tally = tallyBallot(options, [{ unit: "a", option_id: "o2" }, { unit: "b", option_id: "o1" }, { unit: "c", option_id: "o1" }], frozen);
    expect(tally).toEqual({
      options: [
        { key: "o1", label: "Keep", votes: 2, weight: 40 },
        { key: "o2", label: "Replace", votes: 1, weight: 60 },
      ],
      voted: 3,
      weightVoted: 100,
      ignored: 0,
    });
  });

  it("under unit weighting every unit weighs 1", () => {
    const frozen = [{ unit: "a", weight: 1 }, { unit: "b", weight: 1 }, { unit: "c", weight: 1 }];
    const tally = tallyBallot(options, [{ unit: { id: "a" }, option_id: "o1" }, { unit: "b", option_id: "o1" }], frozen);
    expect(tally.options.map((o) => [o.votes, o.weight])).toEqual([[2, 2], [0, 0]]);
    expect(tally).toMatchObject({ voted: 2, weightVoted: 2 });
  });

  it("leaves out a unit not on the list, a second row for a unit, and an unknown option", () => {
    const frozen = [{ unit: "a", weight: 1 }, { unit: "b", weight: 1 }];
    const tally = tallyBallot(
      options,
      [
        { unit: "a", option_id: "o1" },
        { unit: "a", option_id: "o2" },
        { unit: "z", option_id: "o1" },
        { unit: "b", option_id: "gone" },
        { unit: null, option_id: "o1" },
      ],
      frozen
    );
    expect(tally).toMatchObject({ voted: 1, weightVoted: 1, ignored: 4 });
  });

  it("sums weights exactly", () => {
    const frozen = Array.from({ length: 28 }, (_, i) => ({ unit: `u${i}`, weight: 3.5714 }));
    const votes = frozen.map((f) => ({ unit: f.unit, option_id: "o1" }));
    expect(tallyBallot(options, votes, frozen).weightVoted).toBe(99.9992);
    expect(eligibleTotals(frozen).weight).toBe(99.9992);
  });
});

describe("votingWeightInput (the units route)", () => {
  it("leaves an absent weight alone, clears a blank one, and keeps a valid one to four places", () => {
    expect(votingWeightInput(undefined)).toBeNull();
    expect(votingWeightInput(null)).toEqual({ value: null });
    expect(votingWeightInput("  ")).toEqual({ value: null });
    expect(votingWeightInput("3.5714")).toEqual({ value: 3.5714 });
    expect(votingWeightInput(" 3.5714 % ")).toEqual({ value: 3.5714 });
    expect(votingWeightInput(100)).toEqual({ value: 100 });
  });
  it("refuses zero, over 100, five places and junk", () => {
    for (const bad of [0, -1, 100.0001, "3.57145", "abc"]) expect(votingWeightInput(bad)).toHaveProperty("error");
  });
});

describe("weightsStatus (the units page)", () => {
  const u = (id: string, voting_weight: unknown, status = "active") => ({ id, unit_number: id, status, voting_weight }) as any;
  it("says one unit, one vote when no unit has a weight", () => {
    expect(weightsStatus([u("1", null), u("2", null)])).toMatchObject({ weighted: 0, active: 2, tone: "plain" });
  });
  it("warns that a ballot cannot open when only some units have one, ignoring inactive units", () => {
    const s = weightsStatus([u("1", "50"), u("2", null), u("3", null, "inactive")]);
    expect(s).toMatchObject({ weighted: 1, active: 2, tone: "warn" });
    expect(s.sentence).toMatch(/cannot open/);
  });
  it("totals every weight exactly, and warns when it is not 100", () => {
    expect(weightsStatus([u("1", "50"), u("2", "50.0000")])).toMatchObject({ total: 100, tone: "plain" });
    const off = weightsStatus([u("1", "49.99"), u("2", "50")]);
    expect(off).toMatchObject({ total: 99.99, tone: "warn" });
    expect(off.sentence).toContain("99.9900%");
  });
});
