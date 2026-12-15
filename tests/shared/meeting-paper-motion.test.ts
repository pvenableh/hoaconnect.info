import { describe, it, expect } from "vitest";
import { parseMotion } from "#core/shared/meetings/paper/motion";
import { attendanceSummary, attendanceLabel } from "#core/shared/meetings/paper/attendance";
import { minutesFromAgenda } from "#core/shared/meetings/paper/from-agenda";
import { standardAgendaBlocks } from "#core/shared/meetings/paper/from-text";
import type { PaperBlock } from "#core/shared/meetings/paper/blocks";

describe("parseMotion", () => {
  it("reads the plan's example", () => {
    expect(parseMotion("Motion to approve the 2027 budget, moved by Lee, seconded by Park, passed 4-1")).toEqual({
      decision: "Approve the 2027 budget", movedBy: "Lee", seconded: "Park", result: "passed", tally: "4 to 1",
    });
  });
  it("reads a motion whose decision follows the names", () => {
    expect(parseMotion("Motion by Dana Kim, seconded by Lee, to repave the north lot. Failed 2-3.")).toEqual({
      decision: "Repave the north lot", movedBy: "Dana Kim", seconded: "Lee", result: "failed", tally: "2 to 3",
    });
  });
  it("reads a sentence form with a unanimous result", () => {
    const m = parseMotion("Lee moved to accept the treasurer's report. Park seconded. The motion carried unanimously.");
    expect(m).toMatchObject({ decision: "Accept the treasurer's report", movedBy: "Lee", seconded: "Park", result: "passed", tally: "unanimous" });
  });
  it("keeps a surname that is also a stop word, like Board", () => {
    expect(parseMotion("Motion to defer paving, moved by Demo Admin, seconded by Bea Board, passed 3 to 0")).toMatchObject({ movedBy: "Demo Admin", seconded: "Bea Board", tally: "3 to 0" });
  });
  it("reads tabled, and a motion with no result yet", () => {
    expect(parseMotion("Motion to install cameras, moved by Park, seconded by Lee, tabled")).toMatchObject({ result: "tabled", movedBy: "Park" });
    expect(parseMotion("Motion to adjourn, moved by Lee")).toMatchObject({ decision: "Adjourn", movedBy: "Lee", result: null });
  });
  it("does not take the decision's own words for a result", () => {
    expect(parseMotion("Motion to repair the failed gate, moved by Lee")).toMatchObject({ decision: "Repair the failed gate", result: null });
  });
  it("leaves ordinary sentences alone", () => {
    expect(parseMotion("The board discussed the budget at length.")).toBeNull();
    expect(parseMotion("There was a motion in the air about the budget.")).toBeNull();
    expect(parseMotion("")).toBeNull();
  });
});

describe("attendanceSummary", () => {
  it("groups attendees by how they attended, sorted, with their roles", () => {
    const s = attendanceSummary([
      { attendance: "present", role_at_meeting: "President", hoa_member: { first_name: "Lee", last_name: "Wu" } },
      { attendance: "absent", role_at_meeting: "Attendee", hoa_member: { first_name: "Sam", last_name: "Ode" } },
      { attendance: null, role_at_meeting: "Attendee", hoa_member: { first_name: "Ann", last_name: "Bell" } },
      { attendance: "proxy", hoa_member: { first_name: "Ray", last_name: "Cho" } },
    ]);
    expect(s.present.map(attendanceLabel)).toEqual(["Ann Bell", "Lee Wu (President)"]);
    expect(s.absent.map((l) => l.name)).toEqual(["Sam Ode"]);
    expect(s.proxy).toHaveLength(1);
    expect(s.total).toBe(4);
  });
});

describe("minutesFromAgenda", () => {
  it("makes a section of each top-level item, with its children as items under it", () => {
    const agenda: PaperBlock[] = [
      { id: "a", type: "item", text: "Call to order", children: [] },
      { id: "b", type: "item", text: "Reserves", presenter: "Dana", minutes: 20, children: [
        { id: "b1", type: "item", text: "Study", children: [{ id: "b1x", type: "item", text: "Roof", children: [] }] },
        { id: "b2", type: "item", text: "Funding", children: [] },
      ] },
      { id: "p", type: "paragraph", text: "Note for the board" },
    ];
    const out = minutesFromAgenda(agenda);
    expect(out.map((b) => (b.type === "section" ? `# ${b.title}` : b.type === "item" ? `- ${b.text}(${b.children.map((c) => c.text)})` : b.type))).toEqual([
      "# Call to order", "# Reserves", "- Study(Roof)", "- Funding()",
    ]);
    expect(new Set(out.map((b) => b.id)).size).toBe(out.length);
    expect(JSON.stringify(out)).not.toMatch(/presenter|minutes\b.*20/);
  });
  it("works on the standard agenda", () => {
    expect(minutesFromAgenda(standardAgendaBlocks()).filter((b) => b.type === "section")).toHaveLength(5);
  });
});
