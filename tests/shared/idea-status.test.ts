import { describe, expect, it } from "vitest";
import {
  IDEA_STATUS_TEXT,
  IDEA_TRANSITIONS,
  canTransition,
  decideStatusChange,
  ideaLedgerOutcome,
  isReconsideration,
  isReversal,
  movesToVotingOnOpen,
  nextStatuses,
  noteRequired,
} from "#core/shared/ideas/status";
import { IDEA_STATUSES, type IdeaStatus } from "#core/shared/ideas/records";

// The spec's table, written out again so a change to the module has to change this too.
const ALLOWED: Record<IdeaStatus, IdeaStatus[]> = {
  submitted: ["under_review", "declined", "voting", "approved"],
  under_review: ["voting", "approved", "declined", "submitted"],
  voting: ["approved", "declined", "under_review"],
  approved: ["done", "declined"],
  declined: ["under_review"],
  done: ["approved"],
};

describe("the transition table", () => {
  it("allows exactly the spec's moves and refuses every other", () => {
    for (const from of IDEA_STATUSES) {
      for (const to of IDEA_STATUSES) {
        expect(canTransition(from, to), `${from} → ${to}`).toBe(ALLOWED[from].includes(to));
      }
    }
    expect(IDEA_TRANSITIONS).toEqual(ALLOWED);
  });

  it("offers the next statuses in table order, none for an unknown one", () => {
    expect(nextStatuses("approved")).toEqual(["done", "declined"]);
    expect(nextStatuses("pending")).toEqual([]);
    expect(canTransition("submitted", "pending")).toBe(false);
  });

  it("has member-facing words for every status", () => {
    expect(IDEA_STATUS_TEXT).toEqual({
      submitted: "New",
      under_review: "Board is reviewing",
      voting: "Put to a vote",
      approved: "Approved",
      declined: "Not going ahead",
      done: "Done",
    });
  });
});

describe("a status change", () => {
  it("is refused when unknown, unchanged or not in the table", () => {
    expect(decideStatusChange({ from: "x", to: "approved", hasDecision: false })).toEqual({ ok: false, reason: "unknown_status" });
    expect(decideStatusChange({ from: "approved", to: "approved", hasDecision: false })).toEqual({ ok: false, reason: "unchanged" });
    expect(decideStatusChange({ from: "declined", to: "approved", hasDecision: false })).toEqual({ ok: false, reason: "not_allowed" });
    expect(decideStatusChange({ from: "done", to: "submitted", hasDecision: false })).toEqual({ ok: false, reason: "not_allowed" });
  });

  it("needs a note to decline, and only then", () => {
    expect(noteRequired("declined")).toBe(true);
    expect(noteRequired("approved")).toBe(false);
    expect(decideStatusChange({ from: "submitted", to: "declined", hasDecision: false })).toEqual({ ok: false, reason: "note_required" });
    expect(decideStatusChange({ from: "submitted", to: "declined", note: "   ", hasDecision: false })).toEqual({ ok: false, reason: "note_required" });
    expect(decideStatusChange({ from: "submitted", to: "declined", note: " The reserve study covers it. ", hasDecision: false })).toEqual({
      ok: true,
      from: "submitted",
      to: "declined",
      note: "The reserve study covers it.",
    });
    expect(decideStatusChange({ from: "submitted", to: "under_review", hasDecision: false })).toEqual({
      ok: true,
      from: "submitted",
      to: "under_review",
      note: null,
    });
  });

  it("refuses a note over 1 000 characters", () => {
    expect(decideStatusChange({ from: "submitted", to: "approved", note: "x".repeat(1001), hasDecision: false })).toEqual({
      ok: false,
      reason: "note_too_long",
    });
  });

  it("reaches voting only with a linked decision", () => {
    expect(decideStatusChange({ from: "under_review", to: "voting", hasDecision: false })).toEqual({ ok: false, reason: "no_decision" });
    expect(decideStatusChange({ from: "under_review", to: "voting", hasDecision: true, source: "decision_open" }).ok).toBe(true);
  });

  it("by hand, voting needs the linked decision open: not a draft, not closed", () => {
    for (const decisionStatus of ["draft", "closed", null, undefined]) {
      expect(decideStatusChange({ from: "under_review", to: "voting", hasDecision: true, decisionStatus, source: "run" }), String(decisionStatus)).toEqual({
        ok: false,
        reason: "decision_not_open",
      });
    }
    expect(decideStatusChange({ from: "submitted", to: "voting", hasDecision: true, decisionStatus: "open", source: "run" })).toMatchObject({ ok: true, to: "voting" });
    // The opening itself moves the idea while the decision is still read as a draft.
    expect(decideStatusChange({ from: "submitted", to: "voting", hasDecision: true, decisionStatus: "draft", source: "decision_open" }).ok).toBe(true);
  });

  it("a decision opening moves only the ideas the table lets go to voting", () => {
    for (const s of ["submitted", "under_review"]) expect(movesToVotingOnOpen(s)).toBe(true);
    for (const s of ["voting", "approved", "declined", "done"]) expect(movesToVotingOnOpen(s)).toBe(false);
  });
});

describe("the ledger", () => {
  it("records approved, declined and done, a reconsidered decline, and nothing else", () => {
    expect(ideaLedgerOutcome("under_review", "approved")).toEqual({ eventType: "idea_approved", replaces: null });
    expect(ideaLedgerOutcome("voting", "declined")).toEqual({ eventType: "idea_declined", replaces: null });
    expect(ideaLedgerOutcome("approved", "done")).toEqual({ eventType: "idea_done", replaces: null });
    for (const [from, to] of [
      ["submitted", "under_review"],
      ["under_review", "voting"],
      ["voting", "under_review"],
      ["under_review", "submitted"],
      ["submitted", "voting"],
    ] as const) {
      expect(ideaLedgerOutcome(from, to), `${from} → ${to}`).toBeNull();
    }
  });

  it("reopening a declined idea for review is idea_reconsidered, replacing declined (Decided 9)", () => {
    expect(isReconsideration("declined", "under_review")).toBe(true);
    expect(ideaLedgerOutcome("declined", "under_review")).toEqual({ eventType: "idea_reconsidered", replaces: "declined" });
    for (const [from, to] of [
      ["voting", "under_review"],
      ["submitted", "under_review"],
      ["declined", "submitted"],
    ] as const) {
      expect(isReconsideration(from, to), `${from} → ${to}`).toBe(false);
    }
    expect(ideaLedgerOutcome("declined", "submitted")).toBeNull();
  });

  it("writes nothing for a move the table refuses", () => {
    expect(ideaLedgerOutcome("declined", "approved")).toBeNull();
    expect(ideaLedgerOutcome("approved", "approved")).toBeNull();
  });

  it("a reversal carries the outcome it replaces", () => {
    expect(isReversal("approved", "declined")).toBe(true);
    expect(isReversal("done", "approved")).toBe(true);
    expect(ideaLedgerOutcome("approved", "declined")).toEqual({ eventType: "idea_declined", replaces: "approved" });
    expect(ideaLedgerOutcome("done", "approved")).toEqual({ eventType: "idea_approved", replaces: "done" });
    expect(isReversal("under_review", "approved")).toBe(false);
    expect(isReversal("declined", "under_review")).toBe(false);
    expect(isReversal("approved", "done")).toBe(false);
  });
});
