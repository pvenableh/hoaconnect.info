import { describe, expect, it } from "vitest";
import { boardOutcome, rollCallText, type BoardSeat } from "#core/shared/track/board-rule";

const seat = (memberId: string, name: string): BoardSeat => ({ memberId, name });
const five = [seat("1", "Lee"), seat("2", "Park"), seat("3", "Chen"), seat("4", "Diaz"), seat("5", "Ito")];
const votes = (v: Record<string, "yes" | "no" | "abstain">) => Object.entries(v).map(([memberId, vote]) => ({ memberId, vote }));

describe("a vote at a meeting", () => {
  it("passes by more yes than no, and says who voted how", () => {
    const r = boardOutcome({ method: "meeting_vote", seats: five, votes: votes({ 1: "yes", 2: "yes", 3: "yes", 4: "yes", 5: "no" }) });
    expect(r).toMatchObject({ result: "passed", yes: 4, no: 1, abstain: 0, tally: "4 to 1", notVoting: [] });
    expect(r.sentence).toBe("Passed 4 to 1. Yes: Lee, Park, Chen, Diaz. No: Ito.");
  });

  it("sets abstentions aside from the majority but counts them as having voted", () => {
    const r = boardOutcome({ method: "meeting_vote", seats: five, votes: votes({ 1: "yes", 2: "abstain", 3: "abstain" }) });
    expect(r.result).toBe("passed"); // 1 yes of 1 seat voting; 3 of 5 seats voted
    expect(r.sentence).toBe("Passed 1 to 0. Yes: Lee. Abstained: Park, Chen. Not voting: Diaz, Ito.");
  });

  it("fails when fewer than half of all seats voted", () => {
    const r = boardOutcome({ method: "meeting_vote", seats: five, votes: votes({ 1: "yes", 2: "yes" }) });
    expect(r.result).toBe("failed");
    expect(r.reason).toBe("Fewer than half of the seats voted.");
    expect(r.notVoting).toEqual(["Chen", "Diaz", "Ito"]);
  });

  it("fails a tie", () => {
    const r = boardOutcome({ method: "meeting_vote", seats: five.slice(0, 4), votes: votes({ 1: "yes", 2: "yes", 3: "no", 4: "no" }) });
    expect(r).toMatchObject({ result: "failed", tally: "2 to 2", reason: "A tie fails." });
    expect(r.sentence.startsWith("Failed 2 to 2. A tie fails.")).toBe(true);
  });

  it("passes with exactly half of the seats voted", () => {
    expect(boardOutcome({ method: "meeting_vote", seats: five.slice(0, 4), votes: votes({ 1: "yes", 2: "yes" }) }).result).toBe("passed");
  });

  it("ignores votes from people who are no longer seats, and counts a seat once", () => {
    const r = boardOutcome({ method: "meeting_vote", seats: [...five.slice(0, 3), seat("1", "Lee again")], votes: votes({ 1: "yes", 2: "no", 9: "yes", 3: "yes" }) });
    expect(r).toMatchObject({ yes: 2, no: 1, seats: 3, result: "passed" });
  });
});

describe("a vote outside a meeting", () => {
  const three = five.slice(0, 3);
  it("passes only when every seat votes yes", () => {
    expect(boardOutcome({ method: "board_vote", seats: three, votes: votes({ 1: "yes", 2: "yes", 3: "yes" }) }).result).toBe("passed");
  });
  it("fails on one no, one abstention or one seat not voting", () => {
    for (const v of [{ 1: "yes", 2: "yes", 3: "no" }, { 1: "yes", 2: "yes", 3: "abstain" }, { 1: "yes", 2: "yes" }] as const) {
      const r = boardOutcome({ method: "board_vote", seats: three, votes: votes(v) });
      expect(r.result).toBe("failed");
      expect(r.reason).toMatch(/every seat votes yes/);
    }
  });
  it("lists the seat that did not vote", () => {
    const r = boardOutcome({ method: "board_vote", seats: three, votes: votes({ 1: "yes", 2: "yes" }) });
    expect(r.notVoting).toEqual(["Chen"]);
    expect(rollCallText(r)).toBe("Yes: Lee, Park. Not voting: Chen.");
  });
  it("never passes with no seats", () => {
    expect(boardOutcome({ method: "board_vote", seats: [], votes: [] }).result).toBe("failed");
    expect(boardOutcome({ method: "meeting_vote", seats: [], votes: [] }).result).toBe("failed");
  });
});
