/**
 * `ballot_closed` (docs/spec-decisions.md, "Closing and the outcome"): the
 * community's record of a ballot carries counts and weights only, in ballot
 * order, and is written only for an open ballot that closed.
 */
import { describe, expect, it } from "vitest";
import { buildBallotClosedEntry, buildBallotExtendedEntry } from "#core/shared/ledger/entries";
import { categoryFor, defaultVisibilityFor } from "#core/shared/ledger/events";

const input = (over: Partial<Parameters<typeof buildBallotClosedEntry>[0]> = {}): Parameters<typeof buildBallotClosedEntry>[0] => ({
  organizationId: "org-1",
  organizationName: "Oak Court",
  ballot: {
    pollId: "b1",
    title: "  Elevator interiors ",
    closesAt: "2026-12-10T17:00:00Z",
    weighting: "percentage",
    eligibleUnits: 28,
    eligibleWeight: 99.9992,
    quorumPercent: 50,
    thresholdPercent: null,
    thresholdBase: "votes_cast",
  },
  previousStatus: "open",
  results: [
    { label: "Hotel Chic Light", units: 8, weight: 28.5712 },
    { label: "Hotel Chic Dark", units: 11, weight: 39.2854 },
  ],
  unitsVoted: 19,
  weightVoted: 67.8566,
  outcome: {
    outcome: "chosen",
    sentence: "Option 2, Hotel Chic Dark, was chosen: units holding 67.86% of the vote took part (19 of 28 units), quorum of 50% met, 57.89% of the votes cast (11 units)",
    quorumMet: true,
    chosen: "Hotel Chic Dark",
    leaders: ["Hotel Chic Dark"],
  },
  closedBy: "deadline",
  actor: { userId: null, name: "Decision deadline", email: null },
  occurredAt: "2026-12-10T17:05:00Z",
  ...over,
});

describe("buildBallotClosedEntry", () => {
  it("is owner-visible governance, like poll_closed", () => {
    expect(defaultVisibilityFor("ballot_closed")).toBe("owners");
    expect(categoryFor("ballot_closed")).toBe(categoryFor("poll_closed"));
  });

  it("records the tally in ballot order with units and weight, turnout, the rules and the outcome", () => {
    const e = buildBallotClosedEntry(input())!;
    expect(e).toMatchObject({
      event_type: "ballot_closed",
      visibility: "owners",
      actor_user: null,
      actor_name: "Decision deadline",
      occurred_at: "2026-12-10T17:05:00Z",
      summary:
        "Ballot “Elevator interiors” closed at its deadline. Option 2, Hotel Chic Dark, was chosen: units holding 67.86% of the vote took part (19 of 28 units), quorum of 50% met, 57.89% of the votes cast (11 units).",
    });
    expect(e.payload).toEqual({
      organization_name: "Oak Court",
      poll_id: "b1",
      title: "Elevator interiors",
      results: [
        { option: "Hotel Chic Light", units: 8, weight: 28.5712 },
        { option: "Hotel Chic Dark", units: 11, weight: 39.2854 },
      ],
      units_voted: 19,
      weight_voted: 67.8566,
      eligible_units: 28,
      eligible_weight: 99.9992,
      weighting: "percentage",
      quorum_percent: 50,
      quorum_met: true,
      threshold_percent: null,
      threshold_base: "votes_cast",
      outcome: "chosen",
      chosen: "Hotel Chic Dark",
      tied: null,
      outcome_sentence: input().outcome.sentence,
      closed_by: "deadline",
      closed_scheduled_for: "2026-12-10T17:00:00Z",
    });
  });

  it("carries counts and weights only: no field could hold a unit or a voter", () => {
    const e = buildBallotClosedEntry(input())!;
    const keys = (o: unknown): string[] =>
      o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => [k, ...keys(v)]) : [];
    for (const k of keys(e.payload)) expect(k).not.toMatch(/unit_id|^unit$|member|user|voter_names|cast_by/);
  });

  it("names the tied options; a hand close does not say 'at its deadline'", () => {
    const e = buildBallotClosedEntry(
      input({
        closedBy: "hand",
        actor: { userId: "u1", name: "Al Admin", email: null },
        outcome: { outcome: "tied", sentence: "Tied between …", quorumMet: true, chosen: null, leaders: ["A", "B"] },
      })
    )!;
    expect(e.payload).toMatchObject({ tied: ["A", "B"], chosen: null, closed_by: "hand" });
    expect(e.summary).toBe("Ballot “Elevator interiors” closed. Tied between ….");
    expect(e.actor_name).toBe("Al Admin");
  });

  it("only open → closed is an outcome", () => {
    for (const previousStatus of ["closed", "draft", null, undefined]) {
      expect(buildBallotClosedEntry(input({ previousStatus }))).toBeNull();
    }
  });
});

describe("buildBallotExtendedEntry", () => {
  const base = {
    organizationId: "org-1",
    organizationName: "Oak Court",
    ballot: { pollId: "b1", title: " Elevator interiors " },
    from: "2026-12-10T17:00:00.000Z",
    to: "2026-12-17T17:00:00.000Z",
    actor: { userId: "u1", name: "Al Admin", email: null },
    occurredAt: "2026-12-05T10:00:00.000Z",
  };

  it("is owner-visible governance, like the ballot's close", () => {
    expect(defaultVisibilityFor("ballot_extended")).toBe("owners");
    expect(categoryFor("ballot_extended")).toBe(categoryFor("ballot_closed"));
  });

  it("records the old and the new deadline, and never a count", () => {
    const e = buildBallotExtendedEntry(base)!;
    expect(e).toMatchObject({
      event_type: "ballot_extended",
      visibility: "owners",
      actor_name: "Al Admin",
      summary: "The deadline of ballot “Elevator interiors” moved from December 10, 2026 at 5:00 PM UTC to December 17, 2026 at 5:00 PM UTC.",
    });
    expect(e.payload).toEqual({
      organization_name: "Oak Court",
      poll_id: "b1",
      title: "Elevator interiors",
      previous_closes_at: base.from,
      closes_at: base.to,
    });
  });

  it("writes nothing for a deadline that did not move later", () => {
    expect(buildBallotExtendedEntry({ ...base, to: base.from })).toBeNull();
    expect(buildBallotExtendedEntry({ ...base, to: "2026-12-01T00:00:00Z" })).toBeNull();
    expect(buildBallotExtendedEntry({ ...base, to: "not a date" })).toBeNull();
  });
});
