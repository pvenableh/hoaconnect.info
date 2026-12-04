/**
 * The poll live slide's decisions (core/shared/presentations/live-poll.ts):
 * who gets the counts, when the viewer shows them, when it reads again.
 */
import { describe, it, expect } from "vitest";
import {
  livePollCountsSent,
  livePollNeedsReveal,
  livePollOf,
  livePollPercent,
  livePollShare,
  livePollShowsCounts,
  shouldRefreshLiveSlide,
  type LivePollRead,
} from "#core/shared/presentations/live-poll";

const WORK = { canWork: true, canVote: true, voted: false };
const MEMBER = { canWork: false, canVote: true, voted: false };
const VOTED = { ...MEMBER, voted: true };
const NO_BALLOT = { canWork: false, canVote: false, voted: false };

const readOf = (status: "draft" | "open" | "closed", viewer = WORK, withCounts = true): LivePollRead => ({
  kind: "poll",
  poll: {
    id: "p",
    kind: "poll",
    title: "Pool hours",
    status,
    results_visibility: "after_vote",
    options: [{ id: "a", label: "A", summary: null, tags: [], cost: null, cost_note: null, image: null }],
    closes_at: null,
  },
  tally: { results: withCounts ? [{ optionId: "a", label: "A", count: 2, weight: 2 }] : null, votesCast: 2, weightVoted: 2, turnout: "2 people have voted", weighting: null },
  viewer,
});

describe("livePollOf", () => {
  it("keeps ballot order and reads ids and labels as strings", () => {
    const bare = { summary: null, tags: [], cost: null, cost_note: null, image: null };
    expect(livePollOf({ id: 7, title: "T", status: "open", options: [{ id: "x", label: "X" }, { label: "No id" }, null], closes_at: "2030-01-01" })).toEqual({
      id: "7",
      kind: "poll",
      title: "T",
      status: "open",
      results_visibility: "after_vote",
      options: [
        { id: "x", label: "X", ...bare },
        { id: "1", label: "No id", ...bare },
        { id: "2", label: "2", ...bare },
      ],
      closes_at: "2030-01-01",
    });
  });

  it("prefers the option rows, with their rich fields and first image, and a ballot is always after_close", () => {
    const poll = livePollOf({ id: "b", kind: "ballot", status: "open", results_visibility: "after_vote", options: [{ id: "x", label: "Old" }] }, [
      { key: "k1", label: "Sage", summary: "Green", tags: ["Low VOC"], cost: 1200, cost_note: "per floor", images: [{ url: "/api/directus/assets/f1" }, { url: "/x" }] },
    ]);
    expect(poll).toMatchObject({ kind: "ballot", results_visibility: "after_close" });
    expect(poll.options).toEqual([{ id: "k1", label: "Sage", summary: "Green", tags: ["Low VOC"], cost: 1200, cost_note: "per floor", image: "/api/directus/assets/f1" }]);
  });

  it("reads a bad row as a draft with no options, so it is never shown to a member by mistake", () => {
    expect(livePollOf({ id: "p", status: "weird", options: "nope" })).toEqual({
      id: "p",
      kind: "poll",
      title: "",
      status: "draft",
      results_visibility: "after_vote",
      options: [],
      closes_at: null,
    });
  });
});

describe("livePollCountsSent", () => {
  it("whoever works meetings always gets the counts (the viewer holds them)", () => {
    for (const status of ["draft", "open", "closed"] as const) expect(livePollCountsSent(WORK, status)).toBe(true);
  });

  it("a member gets what the polls page shows: after voting, once closed, or with no ballot", () => {
    expect(livePollCountsSent(MEMBER, "open")).toBe(false);
    expect(livePollCountsSent(VOTED, "open")).toBe(true);
    expect(livePollCountsSent(MEMBER, "closed")).toBe(true);
    expect(livePollCountsSent(NO_BALLOT, "open")).toBe(true);
  });

  it("a ballot or an after_close poll sends no counts to anyone until it closes", () => {
    for (const viewer of [WORK, MEMBER, VOTED, NO_BALLOT]) {
      for (const status of ["draft", "open"] as const) expect(livePollCountsSent(viewer, status, "after_close")).toBe(false);
      expect(livePollCountsSent(viewer, "closed", "after_close")).toBe(true);
    }
  });
});

describe("livePollShowsCounts and livePollNeedsReveal", () => {
  it("an open poll waits for the presenter's reveal", () => {
    expect(livePollShowsCounts(readOf("open"), false)).toBe(false);
    expect(livePollNeedsReveal(readOf("open"), false)).toBe(true);
    expect(livePollShowsCounts(readOf("open"), true)).toBe(true);
    expect(livePollNeedsReveal(readOf("open"), true)).toBe(false);
  });

  it("a draft poll waits too: it is open to nobody yet", () => {
    expect(livePollShowsCounts(readOf("draft"), false)).toBe(false);
    expect(livePollNeedsReveal(readOf("draft"), false)).toBe(true);
  });

  it("an open ballot has nothing to reveal", () => {
    const ballot = readOf("open", WORK, false);
    const read = { ...ballot, poll: { ...ballot.poll!, kind: "ballot" as const, results_visibility: "after_close" as const } };
    expect(livePollNeedsReveal(read, false)).toBe(false);
    expect(livePollShowsCounts(read, true)).toBe(false);
  });

  it("a closed poll shows its result at once, with nothing to reveal", () => {
    expect(livePollShowsCounts(readOf("closed"), false)).toBe(true);
    expect(livePollNeedsReveal(readOf("closed"), false)).toBe(false);
  });

  it("a member sees whatever the server sent, with no reveal", () => {
    expect(livePollShowsCounts(readOf("open", VOTED), false)).toBe(true);
    expect(livePollShowsCounts(readOf("open", MEMBER, false), false)).toBe(false);
    expect(livePollShowsCounts(readOf("open", MEMBER, false), true)).toBe(false);
    expect(livePollNeedsReveal(readOf("open", VOTED), false)).toBe(false);
  });

  it("a poll that no longer exists, or no read yet, shows nothing and reveals nothing", () => {
    const gone: LivePollRead = { kind: "poll", poll: null, tally: null, viewer: WORK };
    expect(livePollShowsCounts(gone, true)).toBe(false);
    expect(livePollNeedsReveal(gone, false)).toBe(false);
    expect(livePollShowsCounts(null, true)).toBe(false);
    expect(livePollNeedsReveal(null, false)).toBe(false);
  });
});

describe("shouldRefreshLiveSlide", () => {
  it("reads again only while active, visible and open", () => {
    expect(shouldRefreshLiveSlide({ active: true, visible: true, status: "open" })).toBe(true);
    expect(shouldRefreshLiveSlide({ active: false, visible: true, status: "open" })).toBe(false);
    expect(shouldRefreshLiveSlide({ active: true, visible: false, status: "open" })).toBe(false);
    for (const status of ["closed", "draft", null, undefined] as const) {
      expect(shouldRefreshLiveSlide({ active: true, visible: true, status })).toBe(false);
    }
  });
});

describe("livePollShare", () => {
  it("is a share of the weight that voted on a percentage ballot, else of the votes cast", () => {
    expect(livePollShare({ count: 1, weight: 3.5 }, { votesCast: 2, weightVoted: 7, weighting: "percentage" })).toBe(50);
    expect(livePollShare({ count: 1, weight: 3.5 }, { votesCast: 4, weightVoted: 7, weighting: "unit" })).toBe(25);
    expect(livePollShare(undefined, { votesCast: 4, weightVoted: 4, weighting: null })).toBe(0);
  });
});

describe("livePollPercent", () => {
  it("rounds each option's share of the votes cast, and is 0 with no votes", () => {
    expect(livePollPercent(2, 3)).toBe(67);
    expect(livePollPercent(1, 3)).toBe(33);
    expect(livePollPercent(0, 0)).toBe(0);
    expect(livePollPercent(-1, 4)).toBe(0);
  });
});
