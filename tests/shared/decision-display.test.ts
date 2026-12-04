/**
 * The words the Decisions pages say (core/shared/decisions/display.ts): the
 * caller's state on a list card, the vote confirm (choice, unit, what it is
 * changing from and who set it), costs, the log, and the deadline field.
 */
import { describe, expect, it } from "vitest";
import {
  callerStateSentence,
  costWords,
  deadlineWords,
  fromLocalInput,
  listWords,
  logWords,
  sharePercent,
  toLocalInput,
  voteConfirm,
} from "#core/shared/decisions/display";
import type { DecisionItem } from "#core/shared/decisions/view";

const when = (iso: string) => `[${iso.slice(0, 10)}]`;
const opt = (key: string, label: string) => ({ id: key, key, label, summary: null, tags: [], cost: null, cost_note: null, images: [], attachments: [] });

const decision = (over: Partial<DecisionItem> = {}): DecisionItem =>
  ({
    id: "d1",
    kind: "poll",
    status: "open",
    title: "Lobby",
    description: null,
    body: null,
    cover: null,
    allow_multiple: false,
    is_anonymous: false,
    target_audience: "all",
    results_visibility: "after_vote",
    closes_at: "2026-12-10T12:00:00.000Z",
    opened_at: null,
    closed_at: null,
    quorum_percent: null,
    threshold_percent: null,
    threshold_base: null,
    weighting: null,
    eligible_units: null,
    eligible_weight: null,
    organization: "org",
    date_created: null,
    options: [opt("a", "Option A"), opt("b", "Option B"), opt("c", "Option C")],
    you: { canVote: true, refusal: null, mine: null, units: [] },
    results: { visible: false, turnout: {} as any, options: null, outcome: null },
    ...over,
  }) as DecisionItem;

const unit = (unitId: string, unitNumber: string, vote: { optionId: string; castBy: string | null } | null = null) => ({
  unitId,
  unitNumber,
  vote: vote ? { ...vote, at: "2026-12-01T00:00:00Z" } : null,
  log: [],
});

describe("callerStateSentence", () => {
  it("says a draft is not seen yet", () => {
    expect(callerStateSentence(decision({ status: "draft" }), when)).toMatch(/^Draft/);
  });
  it("names the caller's own poll choice, or asks for a vote by the deadline", () => {
    expect(callerStateSentence(decision({ you: { canVote: true, refusal: null, mine: { optionIds: ["b"], at: null }, units: [] } }), when)).toBe("You voted for Option B");
    expect(callerStateSentence(decision(), when)).toBe("Vote by [2026-12-10]");
    expect(callerStateSentence(decision({ closes_at: null }), when)).toBe("Open for your vote");
  });
  it("says nothing about a caller who does not vote", () => {
    expect(callerStateSentence(decision({ you: { canVote: false, refusal: "not_in_audience", mine: null, units: [] } }), when)).toBeNull();
  });
  it("names the unit's vote for its owner, and each unit's for an owner of two", () => {
    const ballot = { kind: "ballot" as const };
    expect(
      callerStateSentence(decision({ ...ballot, you: { canVote: true, refusal: null, mine: null, units: [unit("U1", "1A", { optionId: "b", castBy: "Jane" })] } }), when)
    ).toBe("Your unit voted for Option B");
    expect(
      callerStateSentence(
        decision({ ...ballot, you: { canVote: true, refusal: null, mine: null, units: [unit("U1", "1A", { optionId: "a", castBy: null }), unit("U2", "2B")] } }),
        when
      )
    ).toBe("Unit 1A voted for Option A · Unit 2B has not voted. Vote by [2026-12-10]");
    expect(callerStateSentence(decision({ ...ballot, status: "closed", you: { canVote: false, refusal: null, mine: null, units: [unit("U1", "1A")] } }), when)).toBe(
      "Your unit did not vote"
    );
  });
});

describe("voteConfirm", () => {
  it("names the choice on a first poll vote, a change, and a withdrawal", () => {
    expect(voteConfirm(decision(), "a", null)).toMatchObject({ title: "Vote for “Option A”?", optionIds: ["a"] });
    const voted = decision({ you: { canVote: true, refusal: null, mine: { optionIds: ["a"], at: null }, units: [] } });
    expect(voteConfirm(voted, "b", null)).toMatchObject({ title: "Change your vote to “Option B”?", optionIds: ["b"] });
    expect(voteConfirm(voted, "b", null).body).toContain("You voted for “Option A”");
    expect(voteConfirm(voted, "a", null)).toMatchObject({ confirmLabel: "Withdraw vote", optionIds: [] });
  });
  it("adds to and removes from a multiple-choice poll's choices", () => {
    const multi = decision({ allow_multiple: true, you: { canVote: true, refusal: null, mine: { optionIds: ["a"], at: null }, units: [] } });
    expect(voteConfirm(multi, "c", null)).toMatchObject({ title: "Add “Option C” to your choices?", optionIds: ["a", "c"] });
    expect(voteConfirm(multi, "a", null)).toMatchObject({ confirmLabel: "Withdraw vote", optionIds: [] });
  });
  it("on a ballot, names what the unit's vote changes from and who set it", () => {
    const d = decision({ kind: "ballot", you: { canVote: true, refusal: null, mine: null, units: [unit("U1", "1A", { optionId: "a", castBy: "Jane Ames" })] } });
    const c = voteConfirm(d, "b", "U1");
    expect(c.title).toBe("Change your unit's vote to “Option B”?");
    expect(c.body).toContain("It stands at “Option A”, set by Jane Ames.");
    expect(c.body).toContain("cannot be withdrawn");
    expect(voteConfirm(d, "a", "U1").unchanged).toBe(true);
  });
  it("names the unit when the owner has more than one", () => {
    const d = decision({ kind: "ballot", you: { canVote: true, refusal: null, mine: null, units: [unit("U1", "1A"), unit("U2", "2B")] } });
    expect(voteConfirm(d, "a", "U2").title).toBe("Vote for “Option A” for Unit 2B?");
  });
});

describe("small words", () => {
  it("lists, prices and dates", () => {
    expect(listWords(["A", "B", "C"])).toBe("A, B and C");
    expect(costWords({ cost: 12500, cost_note: "per unit, one-time" })).toBe("$12,500 per unit, one-time");
    expect(costWords({ cost: 99.5, cost_note: null })).toBe("$99.50");
    expect(costWords({ cost: null, cost_note: null })).toBeNull();
    expect(deadlineWords({ status: "open", closes_at: null, closed_at: null }, when)).toBe("No deadline");
    expect(deadlineWords({ status: "closed", closes_at: "2026-12-10T00:00:00Z", closed_at: "2026-12-09T00:00:00Z" }, when)).toBe("Closed [2026-12-09]");
    expect(sharePercent(1, 3)).toBe(33);
    expect(sharePercent(1, 0)).toBe(0);
  });
  it("says a log row", () => {
    const d = decision();
    expect(logWords(d, { action: "changed", optionIds: ["b"], by: "Jane", at: "" })).toBe("Jane changed it to “Option B”");
    expect(logWords(d, { action: "cast", optionIds: ["a"], by: null, at: "" })).toBe("An owner voted for “Option A”");
  });
  it("round-trips the deadline field through local time", () => {
    const iso = fromLocalInput("2026-12-10T17:30")!;
    expect(toLocalInput(iso)).toBe("2026-12-10T17:30");
    expect(fromLocalInput("")).toBeNull();
    expect(toLocalInput(fromLocalInput("2026-12-10"))).toBe("2026-12-10T23:59");
  });
});
