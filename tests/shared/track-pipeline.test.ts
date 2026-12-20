/** The board's pipeline: columns, cards and the drag rules (core/shared/track/pipeline.ts). */
import { describe, expect, it } from "vitest";
import { columnOf, nextStepOf, pipelineCard, pipelineColumns, pipelineOf, planPipelineMove, tracksForFeatures } from "../../core/shared/track/pipeline";
import type { TrackApproval, TrackDecision, TrackFacts, TrackIdea, TrackProject } from "../../core/shared/track/stage";

const idea = (status = "submitted", o: Partial<TrackIdea> = {}): TrackIdea => ({ id: "i1", title: "Lobby rug", status, dateCreated: "2026-11-02T12:00:00Z", ...o });
const decision = (status = "open", o: Partial<TrackDecision> = {}): TrackDecision => ({ id: "d1", title: "Which rug?", status, closesAt: null, turnout: null, outcome: null, ...o });
const chosen = { outcome: "chosen", sentence: "Option 2 was chosen" };
const approval = (status = "pending", o: Partial<TrackApproval> = {}): TrackApproval => ({
  id: "a1",
  status,
  method: "sign_off",
  yes: 0,
  no: 0,
  decidedAt: null,
  decidedByName: null,
  meeting: null,
  ...o,
});
const project = (status = "planning"): TrackProject => ({ id: "p1", title: "Lobby rug", status });

const card = (f: TrackFacts) => pipelineCard(f)!;
const ON = { ideas: true, polls: true };

describe("columnOf", () => {
  it("puts each track in the stage it waits on", () => {
    expect(columnOf({ idea: idea() })).toBe("idea");
    expect(columnOf({ idea: idea(), decision: decision("draft") })).toBe("discussion");
    expect(columnOf({ decision: decision("open") })).toBe("vote");
    expect(columnOf({ decision: decision("closed", { outcome: chosen }) })).toBe("board");
    expect(columnOf({ decision: decision("closed", { outcome: chosen }), approval: approval("pending") })).toBe("board");
    expect(columnOf({ decision: decision("closed", { outcome: chosen }), approval: approval("passed"), project: project() })).toBe("project");
  });

  it("keeps an approved track with no project in Board, where starting it is the next step", () => {
    expect(columnOf({ decision: decision("closed", { outcome: chosen }), approval: approval("passed") })).toBe("board");
    expect(columnOf({ idea: idea("approved") })).toBe("board");
  });

  it("drops finished tracks", () => {
    expect(columnOf({ idea: idea("declined") })).toBeNull();
    expect(columnOf({ decision: decision("closed", { outcome: { outcome: "tied", sentence: "Tied" } }) })).toBeNull();
    expect(columnOf({ idea: idea(), approval: approval("failed") })).toBeNull();
    expect(columnOf({ decision: decision("closed", { outcome: chosen }), approval: approval("passed"), project: project("completed") })).toBeNull();
  });
});

describe("planPipelineMove", () => {
  it("Idea → Discussion makes the draft decision", () => {
    expect(planPipelineMove(card({ idea: idea() }), "discussion")).toEqual({ ok: true, step: "make_decision", ideaId: "i1" });
  });

  it("Discussion → Vote opens the draft", () => {
    expect(planPipelineMove(card({ idea: idea(), decision: decision("draft") }), "vote")).toEqual({ ok: true, step: "open", decisionId: "d1" });
  });

  it("Vote → Board does nothing and says when it closes", () => {
    const dated = planPipelineMove(card({ decision: decision("open", { closesAt: "2027-01-31T12:00:00Z" }) }), "board");
    expect(dated).toEqual({ ok: false, reason: "Voting closes on January 31, 2027. It moves to Board by itself once it closes." });
    const open = planPipelineMove(card({ decision: decision("open") }), "board");
    expect(open).toEqual({ ok: false, reason: "Voting is open until whoever runs it closes it. It moves to Board once it closes." });
  });

  it("Board → Project opens the hand-off of a passed approval", () => {
    const f = { decision: decision("closed", { outcome: chosen }), approval: approval("passed") };
    expect(planPipelineMove(card(f), "project")).toEqual({ ok: true, step: "handoff", approvalId: "a1" });
  });

  it("Board → Project is refused until the board has said yes", () => {
    const closed = decision("closed", { outcome: chosen });
    expect(planPipelineMove(card({ decision: closed }), "project")).toMatchObject({ ok: false, reason: expect.stringContaining("has not been asked") });
    expect(planPipelineMove(card({ decision: closed, approval: approval("pending") }), "project")).toEqual({ ok: false, reason: "The board has not approved this yet." });
    expect(planPipelineMove(card({ idea: idea("approved") }), "project")).toMatchObject({ ok: false, reason: expect.stringContaining("idea's page") });
    // A caller not told the approval's id (not one who runs decisions).
    expect(planPipelineMove(card({ decision: closed, approval: approval("passed", { id: undefined }) }), "project")).toMatchObject({ ok: false });
  });

  it("refuses going back and skipping, in one sentence", () => {
    const draft = card({ idea: idea(), decision: decision("draft") });
    expect(planPipelineMove(draft, "idea")).toEqual({ ok: false, reason: "A card can't go back to Idea. Change it on its own page." });
    expect(planPipelineMove(card({ idea: idea() }), "board")).toEqual({ ok: false, reason: "One stage at a time: Discussion comes next." });
    expect(planPipelineMove(card({ decision: decision("closed", { outcome: chosen }), approval: approval("passed"), project: project() }), "project")).toBeNull();
  });

  it("every plan is one sentence", () => {
    const f = { decision: decision("open") };
    for (const to of ["idea", "discussion", "board", "project"] as const) {
      const plan = planPipelineMove(card(f), to);
      if (plan && !plan.ok) expect(plan.reason.split(/\.\s/).length).toBeLessThanOrEqual(2);
    }
  });
});

describe("nextStepOf: the button", () => {
  it("names the same step the drag does", () => {
    expect(nextStepOf(card({ idea: idea() }))).toEqual({ to: "discussion", label: "Put to a vote" });
    expect(nextStepOf(card({ idea: idea(), decision: decision("draft") }))).toEqual({ to: "vote", label: "Open the vote" });
    expect(nextStepOf(card({ decision: decision("closed", { outcome: chosen }), approval: approval("passed") }))).toEqual({ to: "project", label: "Start the project" });
  });

  it("has none where the drag is refused", () => {
    expect(nextStepOf(card({ decision: decision("open") }))).toBeNull();
    expect(nextStepOf(card({ decision: decision("closed", { outcome: chosen }), approval: approval("passed"), project: project() }))).toBeNull();
  });
});

describe("features switched off", () => {
  const all: TrackFacts[] = [{ idea: idea() }, { idea: idea("submitted", { id: "i2" }), decision: decision("draft") }, { decision: decision("open", { id: "d2" }) }, { idea: idea("approved", { id: "i3" }) }];

  it("drops the columns", () => {
    expect(pipelineColumns(ON)).toEqual(["idea", "discussion", "vote", "board", "project"]);
    expect(pipelineColumns({ ideas: false, polls: true })).toEqual(["discussion", "vote", "board", "project"]);
    expect(pipelineColumns({ ideas: true, polls: false })).toEqual(["idea", "board", "project"]);
  });

  it("drops the tracks waiting in a column that is off, and everything when both are off", () => {
    expect(tracksForFeatures(all, ON)).toHaveLength(4);
    expect(tracksForFeatures(all, { ideas: false, polls: true }).map(columnOf)).toEqual(["discussion", "vote", "board"]);
    expect(tracksForFeatures(all, { ideas: true, polls: false }).map(columnOf)).toEqual(["idea", "board"]);
    expect(tracksForFeatures(all, { ideas: false, polls: false })).toEqual([]);
  });

  it("groups cards by column", () => {
    const by = pipelineOf(all, ON);
    expect(by.idea.map((c) => c.key)).toEqual(["idea:i1"]);
    expect(by.discussion.map((c) => c.key)).toEqual(["idea:i2"]);
    expect(by.vote.map((c) => c.key)).toEqual(["decision:d2"]);
    expect(by.board.map((c) => c.key)).toEqual(["idea:i3"]);
  });
});
