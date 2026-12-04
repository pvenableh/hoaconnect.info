/**
 * Opening a ballot, pure (core/shared/decisions/opening.ts): the rules in
 * words, owners on file, the refusals, and what the preflight freezes.
 */
import { describe, expect, it } from "vitest";
import { ballotPreflight, byUnitNumber, isVotingOwnerLink, openPreflight, openRefusal, rulesSentence } from "#core/shared/decisions/opening";

const NOW = new Date("2026-12-03T12:00:00Z");

describe("rulesSentence", () => {
  it("plurality, with and without a quorum", () => {
    expect(rulesSentence({ weighting: "unit" })).toBe("The option with the most votes is chosen; a tie decides nothing. No quorum is required.");
    expect(rulesSentence({ weighting: "unit", quorumPercent: "50" })).toBe(
      "The option with the most votes is chosen; a tie decides nothing, provided at least 50% of the units vote."
    );
  });

  it("a threshold of the votes cast or of the eligible vote; quorum by share of the vote when weighted", () => {
    expect(rulesSentence({ weighting: "percentage", quorumPercent: 50, thresholdPercent: "50.01" })).toBe(
      "Passes if units holding at least 50% of the vote take part and one option gets at least 50.01% of the votes cast."
    );
    expect(rulesSentence({ weighting: "unit", thresholdPercent: 75, thresholdBase: "eligible" })).toBe(
      "Passes if one option gets at least 75% of the eligible vote. No quorum is required."
    );
  });

  it("out-of-range settings read as not set", () => {
    expect(rulesSentence({ weighting: "unit", quorumPercent: 0, thresholdPercent: 40 })).toBe(
      "The option with the most votes is chosen; a tie decides nothing. No quorum is required."
    );
  });
});

describe("owners on file", () => {
  const link = (over: Record<string, unknown> = {}) => ({ unit_id: "U1", member_type: "owner" as const, end_date: null, status: "published", member_id: { status: "active" }, ...over });

  it("a current owner link of an active member, not archived", () => {
    expect(isVotingOwnerLink(link(), NOW)).toBe(true);
    expect(isVotingOwnerLink(link({ end_date: "2027-01-01" }), NOW)).toBe(true);
    expect(isVotingOwnerLink(link({ end_date: "2026-01-01" }), NOW)).toBe(false);
    expect(isVotingOwnerLink(link({ member_type: "tenant" }), NOW)).toBe(false);
    expect(isVotingOwnerLink(link({ status: "archived" }), NOW)).toBe(false);
    expect(isVotingOwnerLink(link({ member_id: { status: "inactive" } }), NOW)).toBe(false);
  });
});

describe("the preflight", () => {
  const units = [
    { id: "U10", unit_number: "10", status: "active" as const, voting_weight: null },
    { id: "U2", unit_number: "2", status: "active" as const, voting_weight: null },
    { id: "U3", unit_number: "3", status: "archived" as const, voting_weight: null },
  ];
  const links = [{ unit_id: "U2", member_type: "owner" as const, end_date: null }];

  it("lists units in unit-number order and freezes one vote each", () => {
    expect([...units].sort(byUnitNumber).map((u) => u.unit_number)).toEqual(["2", "3", "10"]);
    const pf = ballotPreflight({ decision: {}, units, links, now: NOW });
    expect(pf).toMatchObject({ ok: true, eligibleUnits: 2, unitsWithoutOwner: [{ id: "U10", unitNumber: "10" }] });
    expect(pf.ok && pf.entries.map((e) => [e.unit, e.weight])).toEqual([["U2", 1], ["U10", 1]]);
    expect(pf.ok && pf.ownerWarning).toBe("1 unit has no owner on file and cannot vote until one is added. It stays on the list and counts toward quorum.");
  });

  it("several units without an owner are counted in the plural", () => {
    const pf = ballotPreflight({ decision: {}, units, links: [], now: NOW });
    expect(pf.ok && pf.ownerWarning).toBe("2 units have no owner on file and cannot vote until one is added. They stay on the list and count toward quorum.");
  });

  it("no active units is refused", () => {
    expect(ballotPreflight({ decision: {}, units: [units[2]!], links, now: NOW })).toMatchObject({ ok: false, reason: "no_units" });
  });

  it("the general refusals come first, for polls too; a poll opens with no list", () => {
    expect(openRefusal({ kind: "poll" }, 1, NOW)).toMatchObject({ reason: "options" });
    expect(openRefusal({ kind: "poll", closes_at: "2026-12-01T00:00:00Z" }, 2, NOW)).toMatchObject({ reason: "deadline_passed" });
    expect(openRefusal({ kind: "poll", allow_multiple: true }, 2, NOW)).toBeNull();
    expect(openRefusal({ kind: "ballot", allow_multiple: true }, 2, NOW)).toMatchObject({ reason: "multiple" });
    expect(openPreflight({ decision: { kind: "poll" }, optionCount: 3, units, links, now: NOW })).toEqual({
      preflight: { kind: "poll", ok: true, options: 3 },
      entries: [],
    });
    const ballot = openPreflight({ decision: { kind: "ballot" }, optionCount: 2, units, links, now: NOW });
    expect(ballot.entries).toHaveLength(2);
    expect("entries" in ballot.preflight).toBe(false);
  });
});
