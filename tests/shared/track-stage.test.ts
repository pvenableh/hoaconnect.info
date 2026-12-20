/** The track's stops, the current one and each sentence (core/shared/track/stage.ts). */
import { describe, expect, it } from "vitest";
import { hasTrack, trackOf, type TrackApproval, type TrackDecision, type TrackFacts, type TrackIdea, type TrackProject } from "../../core/shared/track/stage";

const idea = (status = "submitted", o: Partial<TrackIdea> = {}): TrackIdea => ({ id: "i1", title: "Lobby rug", status, dateCreated: "2026-11-02T12:00:00Z", ...o });
const decision = (status = "open", o: Partial<TrackDecision> = {}): TrackDecision => ({ id: "d1", title: "Which rug?", status, closesAt: null, turnout: "19 of 28 units have voted", outcome: null, ...o });
const chosen = { outcome: "chosen", sentence: "Option 2, Hotel Chic Dark, was chosen: 19 of 28 units voted, 12 of 19 votes" };
const approval = (status = "passed", o: Partial<TrackApproval> = {}): TrackApproval => ({
  status,
  method: "meeting_vote",
  yes: 4,
  no: 1,
  decidedAt: "2027-01-14T20:00:00Z",
  decidedByName: null,
  meeting: { title: "Board meeting", date: "2027-01-14T18:00:00Z" },
  ...o,
});
const project = (status = "planning"): TrackProject => ({ id: "p1", title: "Lobby rug", status });

const states = (f: TrackFacts) => trackOf(f).stages.map((s) => s.state);
const sentence = (f: TrackFacts, key: string) => trackOf(f).stages.find((s) => s.key === key)!.sentence;

describe("trackOf: where it is", () => {
  it("a new idea is at Idea, the rest ahead", () => {
    const f = { idea: idea() };
    expect(trackOf(f)).toMatchObject({ current: "idea", finished: false });
    expect(states(f)).toEqual(["current", "ahead", "ahead", "ahead", "ahead"]);
    expect(sentence(f, "idea")).toBe("Shared on November 2, 2026. The board has not taken it up yet.");
    expect(sentence(f, "vote")).toBe("No vote yet.");
    expect(sentence({ idea: idea("under_review") }, "idea")).toBe("Shared on November 2, 2026. The board is reviewing it.");
  });

  it("a draft decision is at Discussion, and links to the editor", () => {
    const f = { idea: idea(), decision: decision("draft", { turnout: null }) };
    expect(trackOf(f).current).toBe("discussion");
    expect(sentence(f, "discussion")).toBe("The question is being written. Voting has not opened.");
    expect(trackOf(f).furthest).toMatchObject({ kind: "decision", id: "d1", draft: true });
  });

  it("an open decision is at Vote, with turnout and the closing day", () => {
    const f = { idea: idea("voting"), decision: decision("open", { closesAt: "2026-12-30T12:00:00Z" }) };
    expect(trackOf(f).current).toBe("vote");
    expect(sentence(f, "vote")).toBe("Voting is open. 19 of 28 units have voted. It closes on December 30, 2026.");
    expect(states(f)).toEqual(["done", "done", "current", "ahead", "ahead"]);
  });

  it("a vote that chose an option waits at Board; closing approves nothing", () => {
    const f = { decision: decision("closed", { outcome: chosen }) };
    expect(trackOf(f)).toMatchObject({ current: "board", finished: false });
    expect(sentence(f, "vote")).toBe(`${chosen.sentence}.`);
    expect(sentence(f, "board")).toBe("Waiting for the board to take it up.");
    expect(states(f)).toEqual(["skipped", "done", "done", "current", "ahead"]);
    expect(sentence(f, "idea")).toBe("The board started this at a decision.");
  });

  it("a vote that chose nothing stops there", () => {
    const f = { decision: decision("closed", { outcome: { outcome: "tied", sentence: "Tied between A and B" } }) };
    expect(trackOf(f)).toMatchObject({ current: "vote", finished: true });
    expect(sentence(f, "board")).toBe("This did not go further.");
  });

  it("the board's answer, in the line the other pages show", () => {
    const base = { decision: decision("closed", { outcome: chosen }) };
    const passed = { ...base, approval: approval() };
    expect(trackOf(passed)).toMatchObject({ current: "project", finished: false });
    expect(sentence(passed, "board")).toBe("Approved by the board at the Board meeting on January 14, 2027, 4 to 1.");
    expect(sentence(passed, "project")).toBe("The project has not been started.");
    expect(trackOf({ ...base, approval: approval("failed") })).toMatchObject({ current: "board", finished: true });
    for (const status of ["pending", "tabled"]) {
      expect(trackOf({ ...base, approval: approval(status) })).toMatchObject({ current: "board", finished: false });
    }
    // The board may take up a vote that chose nothing.
    const tied = { decision: decision("closed", { outcome: { outcome: "tied", sentence: "Tied" } }), approval: approval("pending") };
    expect(trackOf(tied)).toMatchObject({ current: "board", finished: false });
  });

  it("a project is the last stop, finished when it is", () => {
    const f = { decision: decision("closed", { outcome: chosen }), approval: approval(), project: project("active") };
    expect(trackOf(f)).toMatchObject({ current: "project", finished: false, furthest: { kind: "project", id: "p1" } });
    expect(sentence(f, "project")).toBe("The project is under way.");
    expect(trackOf({ ...f, project: project("completed") }).finished).toBe(true);
  });

  it("an idea that went straight to the board skips the vote", () => {
    const f = { idea: idea("approved"), approval: approval("passed", { method: "sign_off", decidedByName: "Ana Lee", meeting: null }) };
    expect(states(f)).toEqual(["done", "skipped", "skipped", "done", "current"]);
    expect(sentence(f, "board")).toBe("Approved by Ana Lee on January 14, 2027.");
    expect(sentence(f, "vote")).toBe("Decided without a vote.");
    expect(trackOf(f).stages[3]!.record).toMatchObject({ kind: "idea" });
  });

  it("an idea's own status, with no board record", () => {
    expect(trackOf({ idea: idea("approved") })).toMatchObject({ current: "project", finished: false });
    expect(sentence({ idea: idea("approved") }, "board")).toBe("Approved by the board.");
    expect(trackOf({ idea: idea("declined") })).toMatchObject({ current: "board", finished: true });
    expect(sentence({ idea: idea("declined") }, "board")).toBe("The board decided not to go ahead.");
    expect(trackOf({ idea: idea("done") }).finished).toBe(true);
  });
});

describe("trackOf: a record the viewer may not see", () => {
  it("places the track and says nothing about it", () => {
    const f: TrackFacts = { idea: { withheld: true }, decision: { withheld: true, status: "closed" }, approval: { withheld: true }, project: { withheld: true } };
    const t = trackOf(f);
    expect(t.current).toBe("project");
    expect(new Set(t.stages.map((s) => s.sentence))).toEqual(new Set(["Nothing here for you to see."]));
    expect(t.stages.every((s) => !s.record)).toBe(true);
    expect(t.furthest).toBeNull();
    expect(trackOf({ ...f, project: { withheld: true, finished: true } }).finished).toBe(true);
  });

  it("a project the board started by hand has no track", () => {
    expect(hasTrack({ project: project() })).toBe(false);
    expect(hasTrack(null)).toBe(false);
    expect(hasTrack({ idea: idea() })).toBe(true);
  });
});
