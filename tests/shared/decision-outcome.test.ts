import { describe, expect, it } from "vitest";
import { decideOutcome, decisionTallyFromPoll, formatShare, type OutcomeInput } from "#core/shared/decisions/outcome";
import type { DecisionTally } from "#core/shared/decisions/weighting";

const LABELS = ["Classic Light", "Hotel Chic Dark", "Modern Grey"];

/** A unit-weighted tally: each vote weighs 1. */
const unitTally = (counts: number[]): DecisionTally => ({
  options: counts.map((n, i) => ({ key: `o${i + 1}`, label: LABELS[i] ?? `Choice ${i + 1}`, votes: n, weight: n })),
  voted: counts.reduce((a, b) => a + b, 0),
  weightVoted: counts.reduce((a, b) => a + b, 0),
});

/** A percentage-weighted tally: [units, weight] per option. */
const weightTally = (rows: [number, number][]): DecisionTally => ({
  options: rows.map(([votes, weight], i) => ({ key: `o${i + 1}`, label: LABELS[i] ?? `Choice ${i + 1}`, votes, weight })),
  voted: rows.reduce((a, [v]) => a + v, 0),
  weightVoted: Math.round(rows.reduce((a, [, w]) => a + w, 0) * 10_000) / 10_000,
});

const unitBallot = (tally: DecisionTally, over: Partial<OutcomeInput> = {}): OutcomeInput => ({
  kind: "ballot",
  weighting: "unit",
  tally,
  eligibleUnits: 28,
  eligibleWeight: 28,
  quorumPercent: null,
  thresholdPercent: null,
  thresholdBase: "votes_cast",
  ...over,
});

const pctBallot = (tally: DecisionTally, over: Partial<OutcomeInput> = {}): OutcomeInput =>
  unitBallot(tally, { weighting: "percentage", eligibleWeight: "100.0000", ...over });

describe("unit weighting", () => {
  it("chosen under plurality, as the spec says it", () => {
    const r = decideOutcome(unitBallot(unitTally([5, 11, 3]), { quorumPercent: 50 }));
    expect(r.outcome).toBe("chosen");
    expect(r.chosen).toMatchObject({ key: "o2", position: 2, votes: 11 });
    expect(r.quorumMet).toBe(true);
    expect(r.sentence).toBe("Option 2, Hotel Chic Dark, was chosen: 19 of 28 units voted, quorum of 50% met, 11 of 19 votes");
  });

  it("no quorum set: quorumMet is null and the clause is left out", () => {
    const r = decideOutcome(unitBallot(unitTally([5, 11, 3])));
    expect(r.quorumMet).toBeNull();
    expect(r.sentence).toBe("Option 2, Hotel Chic Dark, was chosen: 19 of 28 units voted, 11 of 19 votes");
  });

  it("no_quorum below the share; met at exactly the share", () => {
    const short = decideOutcome(unitBallot(unitTally([8, 5]), { quorumPercent: 50 }));
    expect(short).toMatchObject({ outcome: "no_quorum", chosen: null, quorumMet: false });
    expect(short.sentence).toBe("Quorum of 50% not met: 13 of 28 units voted");
    expect(short.leaders.map((l) => l.key)).toEqual(["o1"]);

    expect(decideOutcome(unitBallot(unitTally([9, 5]), { quorumPercent: 50 }))).toMatchObject({ outcome: "chosen", quorumMet: true });
  });

  it("a fractional quorum: 33.33% of 28 is 9.33 units, so 9 is short and 10 is enough", () => {
    expect(decideOutcome(unitBallot(unitTally([9]), { quorumPercent: "33.3300" })).outcome).toBe("no_quorum");
    expect(decideOutcome(unitBallot(unitTally([10]), { quorumPercent: "33.3300" })).outcome).toBe("chosen");
  });

  it("tied under plurality", () => {
    const r = decideOutcome(unitBallot(unitTally([8, 8, 3]), { quorumPercent: 50 }));
    expect(r).toMatchObject({ outcome: "tied", chosen: null });
    expect(r.leaders.map((l) => l.key)).toEqual(["o1", "o2"]);
    expect(r.sentence).toBe("Tied between Option 1, Classic Light, and Option 2, Hotel Chic Dark: 19 of 28 units voted, quorum of 50% met, 8 votes each");
  });

  it("a three-way tie names all three", () => {
    const r = decideOutcome(unitBallot(unitTally([4, 4, 4])));
    expect(r.sentence).toBe(
      "Tied between Option 1, Classic Light, Option 2, Hotel Chic Dark, and Option 3, Modern Grey: 12 of 28 units voted, 4 votes each"
    );
  });

  it("threshold of votes cast: met at least at the share, not_passed below it", () => {
    const passed = decideOutcome(unitBallot(unitTally([12, 5, 3]), { thresholdPercent: 60 }));
    expect(passed.outcome).toBe("chosen");
    expect(passed.sentence).toBe("Option 1, Classic Light, was chosen: 20 of 28 units voted, 12 of 20 votes, threshold of 60% of the votes cast met");

    const failed = decideOutcome(unitBallot(unitTally([5, 11, 3]), { thresholdPercent: 60, quorumPercent: 50 }));
    expect(failed).toMatchObject({ outcome: "not_passed", chosen: null, quorumMet: true });
    expect(failed.sentence).toBe(
      "No option reached the threshold of 60% of the votes cast: 19 of 28 units voted, quorum of 50% met; the most was Option 2, Hotel Chic Dark, with 11 of 19 votes"
    );
  });

  it("threshold of the eligible vote: a majority of votes cast is not a majority of units", () => {
    const r = decideOutcome(unitBallot(unitTally([12, 3]), { thresholdPercent: 50, thresholdBase: "eligible" }));
    expect(r.outcome).toBe("not_passed");
    expect(r.sentence).toBe(
      "No option reached the threshold of 50% of the eligible vote: 15 of 28 units voted; the most was Option 1, Classic Light, with 12 of 28 eligible votes"
    );
    const met = decideOutcome(unitBallot(unitTally([14, 3]), { thresholdPercent: 50, thresholdBase: "eligible" }));
    expect(met.outcome).toBe("chosen");
    expect(met.sentence).toBe("Option 1, Classic Light, was chosen: 17 of 28 units voted, 14 of 28 eligible votes, threshold of 50% of the eligible vote met");
  });

  it("a 50% threshold that two options both meet is a tie", () => {
    const r = decideOutcome(unitBallot(unitTally([7, 7]), { thresholdPercent: 50 }));
    expect(r.outcome).toBe("tied");
    expect(r.leaders.map((l) => l.key)).toEqual(["o1", "o2"]);
  });

  it("not_passed names every option tied for the most", () => {
    const r = decideOutcome(unitBallot(unitTally([4, 4, 2]), { thresholdPercent: 60 }));
    expect(r.sentence).toBe(
      "No option reached the threshold of 60% of the votes cast: 10 of 28 units voted; the most was Option 1, Classic Light, and Option 2, Hotel Chic Dark, with 4 votes each"
    );
  });

  it("no_votes, with or without a quorum", () => {
    const none = decideOutcome(unitBallot(unitTally([0, 0])));
    expect(none).toMatchObject({ outcome: "no_votes", chosen: null, leaders: [], quorumMet: null });
    expect(none.sentence).toBe("No votes were cast: none of the 28 units voted");
    expect(decideOutcome(unitBallot(unitTally([0, 0]), { quorumPercent: 50 }))).toMatchObject({ outcome: "no_votes", quorumMet: false });
  });

  it("a single option: chosen with any vote under plurality, held to a threshold like any other", () => {
    expect(decideOutcome(unitBallot(unitTally([1]))).sentence).toBe("Option 1, Classic Light, was chosen: 1 of 28 units voted, 1 of 1 vote");
    expect(decideOutcome(unitBallot(unitTally([3]), { thresholdPercent: 50, thresholdBase: "eligible" })).outcome).toBe("not_passed");
  });

  it("no options at all is no votes", () => {
    expect(decideOutcome(unitBallot({ options: [], voted: 0, weightVoted: 0 })).outcome).toBe("no_votes");
  });

  it("ignores a threshold below 50 or a quorum above 100 as not set", () => {
    expect(decideOutcome(unitBallot(unitTally([5, 4]), { thresholdPercent: 40 })).outcome).toBe("chosen");
    expect(decideOutcome(unitBallot(unitTally([5, 4]), { quorumPercent: 140 })).quorumMet).toBeNull();
  });

  it("one unit: singular words", () => {
    const r = decideOutcome(unitBallot(unitTally([1, 0]), { eligibleUnits: 1, eligibleWeight: 1 }));
    expect(r.sentence).toBe("Option 1, Classic Light, was chosen: 1 of 1 unit voted, 1 of 1 vote");
  });
});

describe("percentage weighting", () => {
  // 28 units; 19 voted holding 61.25% of the interest.
  const TALLY = weightTally([[5, 15], [11, 35], [3, 11.25]]);

  it("chosen: shares of the vote, with unit counts in brackets", () => {
    const r = decideOutcome(pctBallot(TALLY, { quorumPercent: 50 }));
    expect(r.outcome).toBe("chosen");
    expect(r.sentence).toBe(
      "Option 2, Hotel Chic Dark, was chosen: units holding 61.25% of the vote took part (19 of 28 units), quorum of 50% met, 57.14% of the votes cast (11 units)"
    );
  });

  it("quorum is on weight, not units: a majority of units holding 40% is short of 50%", () => {
    const r = decideOutcome(pctBallot(weightTally([[10, 25], [5, 15]]), { quorumPercent: 50 }));
    expect(r.outcome).toBe("no_quorum");
    expect(r.sentence).toBe("Quorum of 50% not met: units holding 40% of the vote took part (15 of 28 units)");
  });

  it("the winner is the most weight, not the most units", () => {
    const r = decideOutcome(pctBallot(weightTally([[10, 20], [2, 30]])));
    expect(r.chosen?.key).toBe("o2");
    expect(r.sentence).toBe(
      "Option 2, Hotel Chic Dark, was chosen: units holding 50% of the vote took part (12 of 28 units), 60% of the votes cast (2 units)"
    );
  });

  it("threshold on weight, of votes cast and of the eligible vote", () => {
    const cast = decideOutcome(pctBallot(TALLY, { thresholdPercent: 55 }));
    expect(cast.outcome).toBe("chosen");
    expect(cast.sentence).toBe(
      "Option 2, Hotel Chic Dark, was chosen: units holding 61.25% of the vote took part (19 of 28 units), 57.14% of the votes cast (11 units), threshold of 55% of the votes cast met"
    );

    const eligible = decideOutcome(pctBallot(TALLY, { thresholdPercent: 50, thresholdBase: "eligible" }));
    expect(eligible.outcome).toBe("not_passed");
    expect(eligible.sentence).toBe(
      "No option reached the threshold of 50% of the eligible vote: units holding 61.25% of the vote took part (19 of 28 units); the most was Option 2, Hotel Chic Dark, with 35% of the eligible vote (11 units)"
    );
  });

  it("tied on weight, whatever the unit counts", () => {
    const r = decideOutcome(pctBallot(weightTally([[5, 30], [6, 30], [1, 5]])));
    expect(r.outcome).toBe("tied");
    expect(r.sentence).toBe(
      "Tied between Option 1, Classic Light, and Option 2, Hotel Chic Dark: units holding 65% of the vote took part (12 of 28 units), 46.15% of the votes cast each (5 and 6 units)"
    );
  });

  it("weights that do not total 100: quorum and shares are of the actual total", () => {
    // 28 × 3.5714 = 99.9992. Fourteen units hold exactly half of it.
    const half = 14 * 3.5714;
    const r = decideOutcome(pctBallot(weightTally([[14, half]]), { eligibleWeight: "99.9992", quorumPercent: 50 }));
    expect(r).toMatchObject({ outcome: "chosen", quorumMet: true });
    expect(r.sentence).toBe(
      "Option 1, Classic Light, was chosen: units holding 50% of the vote took part (14 of 28 units), quorum of 50% met, 100% of the votes cast (14 units)"
    );
    const short = decideOutcome(pctBallot(weightTally([[13, 13 * 3.5714]]), { eligibleWeight: "99.9992", quorumPercent: 50 }));
    expect(short.outcome).toBe("no_quorum");
  });

  it("no_votes reads the same as under unit weighting", () => {
    expect(decideOutcome(pctBallot(weightTally([[0, 0], [0, 0]]))).sentence).toBe("No votes were cast: none of the 28 units voted");
  });
});

describe("polls", () => {
  const poll = (tally: DecisionTally, over: Partial<OutcomeInput> = {}): OutcomeInput => ({ kind: "poll", tally, ...over });

  it("plurality on votes; quorum, threshold and weighting do not apply", () => {
    const r = decideOutcome(poll({ ...unitTally([3, 7]), voted: 10 }, { quorumPercent: 90, thresholdPercent: 90, eligibleUnits: 100, weighting: "percentage" }));
    expect(r).toMatchObject({ outcome: "chosen", quorumMet: null });
    expect(r.sentence).toBe("Option 2, Hotel Chic Dark, was chosen: 10 members voted, 7 of 10 votes");
  });

  it("multiple choice: votes cast exceed the people who voted", () => {
    const r = decideOutcome(poll({ ...unitTally([4, 6, 2]), voted: 7 }));
    expect(r.sentence).toBe("Option 2, Hotel Chic Dark, was chosen: 7 members voted, 6 of 12 votes");
  });

  it("tied and no votes", () => {
    expect(decideOutcome(poll({ ...unitTally([2, 2]), voted: 4 })).sentence).toBe(
      "Tied between Option 1, Classic Light, and Option 2, Hotel Chic Dark: 4 members voted, 2 votes each"
    );
    expect(decideOutcome(poll(unitTally([0, 0])))).toMatchObject({ outcome: "no_votes", sentence: "No votes were cast" });
  });

  it("a row with no kind is a poll", () => {
    expect(decideOutcome({ kind: null, tally: { ...unitTally([1, 0]), voted: 1 } }).sentence).toBe(
      "Option 1, Classic Light, was chosen: 1 member voted, 1 of 1 vote"
    );
  });

  it("reads today's server tally", () => {
    const tally = decisionTallyFromPoll({
      results: [
        { optionId: "o1", label: "Yes", count: 3 },
        { optionId: "o2", label: "No", count: 1 },
      ],
      votesCast: 4,
      voters: 4,
    });
    expect(tally).toEqual({
      options: [
        { key: "o1", label: "Yes", votes: 3, weight: 3 },
        { key: "o2", label: "No", votes: 1, weight: 1 },
      ],
      voted: 4,
      weightVoted: 4,
    });
    expect(decideOutcome({ kind: "poll", tally }).sentence).toBe("Option 1, Yes, was chosen: 4 members voted, 3 of 4 votes");
  });
});

describe("formatShare", () => {
  it("two places at most, no trailing zeros", () => {
    expect(formatShare(50)).toBe("50%");
    expect(formatShare(61.25)).toBe("61.25%");
    expect(formatShare(57.142857)).toBe("57.14%");
    expect(formatShare(33.3)).toBe("33.3%");
  });
});
