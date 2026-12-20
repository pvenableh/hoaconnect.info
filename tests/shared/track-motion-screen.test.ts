/**
 * A board motion on the meeting room's screen (docs/spec-decision-track.md,
 * slice 2, "In the meeting"): counts only while the vote is open, the roll
 * call by name once decided, and which agenda slide is which motion.
 */
import { describe, expect, it } from "vitest";
import { motionScreenOf, motionTurnout, shouldRefreshMotion } from "#core/shared/track/motion-screen";
import { roomSlides } from "#core/shared/meetings/room";

const seats = [
  { memberId: "m1", name: "Ann Lee" },
  { memberId: "m2", name: "Bo Park" },
  { memberId: "m3", name: "Cy Chen" },
  { memberId: "m4", name: "Di Diaz" },
  { memberId: "m5", name: "Ed Ito" },
];
const approval = (over: Record<string, unknown> = {}) => ({
  id: "ap1",
  motion: "Approve Option 2, Dark, at $18,400",
  method: "meeting_vote",
  status: "pending",
  optionLabel: "Dark",
  optionCost: 18400,
  note: null,
  ...over,
});
const votes = [
  { memberId: "m1", vote: "yes" as const },
  { memberId: "m2", vote: "no" as const },
  { memberId: "m3", vote: "yes" as const },
];

describe("the turnout line", () => {
  it("counts directors, never more than the seats", () => {
    expect(motionTurnout(3, 5)).toBe("3 of 5 directors have voted");
    expect(motionTurnout(0, 5)).toBe("0 of 5 directors have voted");
    expect(motionTurnout(1, 1)).toBe("1 of 1 director has voted");
    expect(motionTurnout(9, 2)).toBe("2 of 2 directors have voted");
  });
});

describe("an open motion", () => {
  it("carries the count, the option and the caller's own vote, and no names", () => {
    const s = motionScreenOf({ approval: approval(), seats, votes, open: true, mine: "m2", image: "/api/directus/assets/f1" });
    expect(s).toMatchObject({
      status: "pending",
      open: true,
      voted: 3,
      seats: 5,
      turnout: "3 of 5 directors have voted",
      roll: null,
      option: { label: "Dark", cost: 18400, image: "/api/directus/assets/f1" },
      viewer: { canVote: true, myVote: "no" },
    });
    const text = JSON.stringify(s);
    for (const name of ["Ann Lee", "Bo Park", "Cy Chen"]) expect(text).not.toContain(name);
  });

  it("gives no buttons to someone without a seat, or once the vote is not open", () => {
    expect(motionScreenOf({ approval: approval(), seats, votes, open: true, mine: null }).viewer).toEqual({ canVote: false, myVote: null });
    expect(motionScreenOf({ approval: approval(), seats, votes, open: true, mine: "gone" }).viewer.canVote).toBe(false);
    expect(motionScreenOf({ approval: approval(), seats, votes, open: false, mine: "m1" }).viewer).toEqual({
      canVote: false,
      myVote: "yes",
    });
  });

  it("counts only votes from the seats", () => {
    const s = motionScreenOf({ approval: approval(), seats, votes: [...votes, { memberId: "left", vote: "yes" }], open: true, mine: null });
    expect(s.voted).toBe(3);
  });

  it("has no option line when the motion was written by hand", () => {
    expect(motionScreenOf({ approval: approval({ optionLabel: null, optionCost: null }), seats, votes, open: true, mine: null }).option).toBeNull();
  });
});

describe("a decided motion", () => {
  it("names the roll call with the result", () => {
    const s = motionScreenOf({ approval: approval({ status: "passed" }), seats, votes, open: false, mine: null });
    expect(s.roll).toEqual({
      result: "Passed 2 to 1.",
      sentence: "Passed 2 to 1. Yes: Ann Lee, Cy Chen. No: Bo Park. Not voting: Di Diaz, Ed Ito.",
      yes: ["Ann Lee", "Cy Chen"],
      no: ["Bo Park"],
      abstain: [],
      notVoting: ["Di Diaz", "Ed Ito"],
    });
  });

  it("says why it failed", () => {
    const tie = [
      { memberId: "m1", vote: "yes" as const },
      { memberId: "m2", vote: "no" as const },
      { memberId: "m3", vote: "abstain" as const },
    ];
    expect(motionScreenOf({ approval: approval({ status: "failed" }), seats, votes: tie, open: false, mine: null }).roll?.result).toBe("Failed 1 to 1. A tie fails.");
  });

  it("a sign-off has no roll call or count: it says who signed it", () => {
    const s = motionScreenOf({
      approval: approval({ method: "sign_off", status: "passed", decidedByName: "Avery Admin" }),
      seats,
      votes: [],
      open: false,
      mine: null,
    });
    expect(s).toMatchObject({ roll: null, signedOff: "Approved by Avery Admin." });
    expect(motionScreenOf({ approval: approval({ method: "sign_off", status: "failed" }), seats, votes: [], open: false, mine: null }).signedOff).toBe(
      "Not approved by the board's sign-off."
    );
    expect(motionScreenOf({ approval: approval({ status: "passed" }), seats, votes, open: false, mine: null }).signedOff).toBeNull();
  });

  it("tabled: no roll call, the note", () => {
    const s = motionScreenOf({
      approval: approval({ status: "tabled", note: "Waiting on quotes" }),
      seats,
      votes: [],
      open: false,
      mine: null,
    });
    expect(s).toMatchObject({ roll: null, note: "Waiting on quotes" });
  });
});

describe("reading again", () => {
  it("only while on screen, visible and open; a failed first read retries", () => {
    const open = { open: true };
    expect(shouldRefreshMotion({ active: true, visible: true, screen: open })).toBe(true);
    expect(shouldRefreshMotion({ active: false, visible: true, screen: open })).toBe(false);
    expect(shouldRefreshMotion({ active: true, visible: false, screen: open })).toBe(false);
    expect(shouldRefreshMotion({ active: true, visible: true, screen: { open: false } })).toBe(false);
    expect(shouldRefreshMotion({ active: true, visible: true, screen: null, failed: true })).toBe(true);
    expect(shouldRefreshMotion({ active: true, visible: true, screen: null })).toBe(false);
  });
});

describe("the room's slides and their motions", () => {
  const blocks: any[] = [
    { id: "1", type: "section", title: "Opening" },
    { id: "2", type: "item", text: "Call to order", children: [] },
    { id: "3", type: "section", title: "Motions" },
    { id: "4", type: "item", text: "Approve the lobby", approval: "ap1", children: [] },
  ];
  const motion = (id: string, method = "meeting_vote", text = `Motion ${id}`) => ({ approval: { id, motion: text, method } });

  it("marks each motion's agenda line by its approval", () => {
    expect(roomSlides(blocks)).toEqual({
      points: ["Opening", "Call to order", "Motions", "Approve the lobby"],
      approvals: [null, null, null, "ap1"],
    });
  });

  it("adds a meeting vote missing from the agenda shown, once, at the end", () => {
    const out = roomSlides(blocks, [motion("ap1"), motion("ap2", "meeting_vote", "  Approve   the pool "), motion("ap3", "sign_off"), motion("ap4", "meeting_vote", " ")]);
    expect(out.points.slice(4)).toEqual(["Approve the pool"]);
    expect(out.approvals.slice(4)).toEqual(["ap2"]);
  });
});
