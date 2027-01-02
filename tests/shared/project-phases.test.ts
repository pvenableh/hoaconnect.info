/** A project made of phases (core/shared/projects/phases.ts): the sums, the one story, and what residents are told. Made-up figures. */
import { describe, expect, it } from "vitest";
import { finishQuestion, phaseWords, residentRows, shownLinks, wholeCost, wholeCounts, wholePayments, wholeSpan, wholeSteps } from "#core/shared/projects/phases";
import { projectLanes } from "#core/shared/projects/lanes";

const pay = (id: string, date: string, amount: number, label = "Work") => ({ id, date, amount, label, stepId: null, hasPaper: null, vendorId: null });
const project = {
  id: "p", title: "Big Repair", status: "active", budget_amount: "100", payments: [pay("a", "2026-01-05", 40, "Permits")], files: [1], vendors: [{ hoa_vendors_id: { id: "v1" } }],
  events: [{ id: "s1", title: "Vote", status: "completed", event_date: "2026-01-01" }],
  phases: [
    { id: "f1", title: "Windows", status: "completed", budget_amount: "1000.10", payments: [pay("b", "2026-03-01", 700.05), pay("c", "2026-01-02", 400.05)], start_date: "2026-02-01", completion_date: "2026-04-01", vendors: [{ hoa_vendors_id: "v1" }, { hoa_vendors_id: "v2" }], files: [1, 2],
      events: [{ id: "s2", title: "Installed", status: "completed", event_date: "2026-03-01" }] },
    { id: "f2", title: "Gates", status: "on_hold", budget_amount: null, payments: [], expense_total: 60, start_date: "2026-01-15",
      events: [{ id: "s3", title: "Measure", status: "planned", event_date: "2026-02-01" }, { id: "s4", title: "Someday", status: "planned" }] },
  ],
};

describe("the whole project's money", () => {
  it("adds its own part and each phase's once, grouped by phase, largest first", () => {
    const c = wholeCost(project);
    expect([c.paid, c.budget, c.over, c.unbudgeted]).toEqual([1200.1, 1100.1, 100, 1]);
    expect(c.groups.map((g) => [g.label, g.amount])).toEqual([["Windows", 1100.1], ["Gates", 60], ["Shared costs", 40]]);
  });
  it("without phases is the project's own cost, by what each payment was for", () => {
    expect(wholeCost({ ...project, phases: [] })).toMatchObject({ paid: 40, budget: 100, unbudgeted: 0, groups: [{ label: "Permits" }] });
  });
  it("keeps what a dropped phase cost, and lets its budget go", () => {
    const dropped = { ...project, phases: [{ ...project.phases[0]!, status: "archived" }] };
    expect(wholeCost(dropped)).toMatchObject({ paid: 1140.1, budget: 100 });
  });
  it("lists every payment by date with the phase it is on, or none when they were not read", () => {
    expect(wholePayments(project)!.map((p) => [p.id, p.projectId, p.phase])).toEqual([["c", "f1", "Windows"], ["a", "p", null], ["b", "f1", "Windows"]]);
    expect(wholePayments({ ...project, payments: null })).toBeNull();
  });
  it("counts a vendor on two phases once, and every file", () => {
    expect(wholeCounts(project)).toEqual({ vendors: 2, files: 3 });
  });
});

describe("the whole project's time", () => {
  it("runs from its earliest phase unless it has its own dates", () => {
    expect(wholeSpan(project)).toEqual({ start: "2026-01-15", end: "2026-04-01" });
    expect(wholeSpan({ ...project, start_date: "2025-12-01" }).start).toBe("2025-12-01");
  });
  it("tells one story in date order, undated last, each step judged by its own phase", () => {
    const s = wholeSteps(project, "2026-06-01");
    expect(s.map((x) => [x.id, x.phase?.title ?? null, x.stateLabel])).toEqual([["s1", null, "Done"], ["s3", "Gates", "On hold"], ["s2", "Windows", "Done"], ["s4", "Gates", "No date"]]);
  });
  it("calls one step next, not one in each phase", () => {
    const ahead = (id: string, d: string) => ({ id, title: id, status: "active", events: [{ id: `${id}-s`, status: "planned", event_date: d }] });
    expect(wholeSteps({ id: "p", status: "active", phases: [ahead("x", "2026-09-01"), ahead("y", "2026-08-01")] }, "2026-06-01").map((s) => s.stateLabel)).toEqual(["Next", ""]);
  });
  it("puts phases under their project on the calendar, and stretches its line over them", () => {
    const lanes = projectLanes(
      [
        { id: "z", title: "Lobby", start_date: "2026-01-20" },
        { id: "f", title: "Windows", start_date: "2026-01-02", due_date: "2026-05-01", parent_project: { id: "p" } },
        { id: "p", title: "Big Repair", start_date: "2026-01-10" },
      ],
      "2026-06-01"
    );
    expect(lanes.map((l) => [l.id, l.phaseOf, l.start, l.end])).toEqual([["p", null, "2026-01-02", "2026-05-01"], ["f", "Big Repair", "2026-01-02", "2026-05-01"], ["z", null, "2026-01-20", "2026-01-20"]]);
    expect(projectLanes([{ id: "f", start_date: "2026-01-02", parent_project: { id: "gone" } }], "2026-06-01")[0]!.phaseOf).toBeNull();
  });
});

describe("words", () => {
  it("counts phases and asks before finishing with any open", () => {
    expect(phaseWords(project.phases)).toBe("2 phases, 1 done");
    expect(phaseWords([])).toBeNull();
    expect(finishQuestion(project.phases)!.title).toBe("Finish with 1 phase still open?");
    expect(finishQuestion([{ status: "completed" }, { status: "archived" }])).toBeNull();
  });
});

describe("what residents are told", () => {
  const hidden = { id: "h", title: "Secret", member_visible: false };
  const shown = { id: "s", title: "Shown", member_visible: true };
  it("never names a hidden phase, project or step", () => {
    const row = shownLinks({ id: "x", children: [hidden, { ...shown, status: "active" }, { id: "n", title: "Unset", member_visible: null }], parent_project: hidden, parent_event: { id: "e", title: "Secret step", project: hidden } });
    expect(row).toEqual({ id: "x", children: [{ id: "s", title: "Shown", status: "active" }], parent_project: null, parent_event: null });
    expect(shownLinks({ id: "x", parent_project: shown, parent_event: { id: "e", title: "Step", project: shown } })).toEqual({ id: "x", parent_project: { id: "s", title: "Shown" }, parent_event: { id: "e", title: "Step", project: { id: "s" } } });
  });
  it("leaves out payment and notice steps, and any word of them, except for a board seat", () => {
    const row = {
      id: "x",
      events: [
        { id: "1", title: "Work starts", kind_hint: "start", depends_on: { id: "2", title: "Deposit", kind_hint: "payment" } },
        { id: "2", title: "Deposit", kind_hint: "payment" },
        { id: "3", title: "Last day to give notice", kind_hint: "notice" },
        { id: "4", title: "Older step", kind_hint: null, depends_on: { id: "1", title: "Work starts", kind_hint: "start" } },
      ],
      parent_event: { id: "3", title: "Last day to give notice", kind_hint: "notice", project: shown },
    };
    expect(shownLinks(row)).toEqual({
      id: "x",
      events: [{ id: "1", title: "Work starts", kind_hint: "start", depends_on: null }, { id: "4", title: "Older step", kind_hint: null, depends_on: { id: "1", title: "Work starts" } }],
      parent_event: null,
    });
    expect(shownLinks(row, true).parent_event).toEqual({ id: "3", title: "Last day to give notice", project: { id: "s" } });
    expect(shownLinks(row, true).events.map((e: any) => e.title)).toEqual(row.events.map((e) => e.title));
  });
  it("lists a shown phase of a hidden project on its own, and a shown project's phases under it", () => {
    const rows = [{ id: "a", parent_project: hidden }, { id: "b", parent_project: shown }, { id: "c", parent_project: null }];
    expect(residentRows(rows, "none").map((r) => r.id)).toEqual(["a", "c"]);
    expect(residentRows(rows, "s").map((r) => r.id)).toEqual(["b"]);
    expect(residentRows(rows, "h")).toEqual([]);
  });
});
