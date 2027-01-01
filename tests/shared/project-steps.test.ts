import { describe, it, expect } from "vitest";
import { axisDay, earliestStartAfter, possiblePredecessors, projectSteps, stepAxis, stepDates, todayInView, viewerDay } from "#core/shared/projects/steps";

const TODAY = "2026-12-16";
const events = [
  { id: "walk", title: "Final walkthrough", event_date: "2027-01-06", depends_on: "l3" },
  { id: "l3", title: "Paint level 3", event_date: "2026-12-28", duration_days: 6, depends_on: { id: "l2" } },
  { id: "nodate", title: "Touch-ups" },
  { id: "l2", title: "Paint level 2", event_date: "2026-12-17", duration_days: 6, depends_on: "pick" },
  { id: "pick", title: "Board picks a painter", event_date: "2026-12-15", depends_on: "bids", approval: "needs_approval" },
  { id: "bids", title: "Collect bids", event_date: "2026-12-07", duration_days: 5, status: "completed" },
];

describe("projectSteps", () => {
  const steps = projectSteps(events, TODAY);
  it("lists dated steps by day, then undated ones, each with one state", () => {
    expect(steps.map((s) => [s.number, s.id, s.state, s.stateLabel, s.dates])).toEqual([
      [1, "bids", "done", "Done", "Dec 7 – 11"],
      [2, "pick", "late", "1 day late", "Dec 15"],
      [3, "l2", "next", "Next", "Dec 17 – 24"],
      [4, "l3", "upcoming", "", "Dec 28 – Jan 4, 2027"],
      [5, "walk", "upcoming", "", "Jan 6, 2027"],
      [6, "nodate", "undated", "No date", ""],
    ]);
  });
  it("says what a step comes after, what is one day, and what needs approval", () => {
    const by = Object.fromEntries(steps.map((s) => [s.id, s]));
    expect(by.l3!.after).toEqual({ id: "l2", title: "Paint level 2" });
    expect(by.bids!.after).toBeNull();
    expect([by.pick!.isPoint, by.l2!.isPoint, by.nodate!.isPoint]).toEqual([true, false, false]);
    expect(by.pick!.approvalLabel).toBe("Needs approval");
  });
  it("is in progress on its first and last day, and late the day after", () => {
    const at = (today: string) => projectSteps([events[3]!], today)[0]!.state;
    expect([at("2026-12-16"), at("2026-12-17"), at("2026-12-24"), at("2026-12-25")]).toEqual(["next", "current", "current", "late"]);
  });
  it("is never late while the project is on hold", () => {
    const held = projectSteps(events, TODAY, "on_hold");
    expect(held.map((s) => [s.id, s.state, s.stateLabel]).slice(0, 3)).toEqual([["bids", "done", "Done"], ["pick", "upcoming", "On hold"], ["l2", "next", "Next"]]);
    expect(projectSteps(events, TODAY, "active").find((s) => s.id === "pick")!.state).toBe("late");
  });
  it("leaves archived steps out", () => {
    expect(projectSteps([{ ...events[0]!, status: "archived" }], TODAY)).toEqual([]);
  });
});

describe("coming after", () => {
  it("offers no step that already waits on this one, however far down", () => {
    expect(possiblePredecessors(events, "pick").map((e) => e.id)).toEqual(["nodate", "bids"]);
    expect(possiblePredecessors(events, null)).toHaveLength(6);
  });
  it("survives a loop already saved", () => {
    expect(possiblePredecessors([{ id: "a", depends_on: "b" }, { id: "b", depends_on: "a" }, { id: "c" }], "a").map((e) => e.id)).toEqual(["c"]);
  });
  it("starts the next working day after it ends", () => {
    expect(earliestStartAfter(events[5])).toBe("2026-12-14");
    expect(earliestStartAfter({ id: "x" })).toBeNull();
  });
});

describe("the chart's axis", () => {
  const axis = stepAxis(projectSteps(events, TODAY), TODAY);
  it("names every month it touches, the first one included, with the year only when it changes", () => {
    expect(axis.first).toBe("2026-12-04");
    expect(axis.months.map((m) => [m.label, m.at])).toEqual([["December", 0], ["January 2027", 28]]);
    expect(axis.months.reduce((n, m) => n + m.days, 0)).toBe(axis.days);
    expect(axis.weeks[0]).toEqual({ at: 3, label: "7" });
    expect(axisDay(axis, TODAY)).toBe(12);
  });
  it("still draws today when nothing is dated", () => {
    expect(stepAxis([], TODAY).days).toBe(9);
  });
});

it("says a span in one month once, with its year when it is another", () => {
  expect(stepDates("2027-02-01", "2027-02-05", TODAY)).toBe("Feb 1 – 5, 2027");
  expect(viewerDay(new Date(2026, 11, 6, 23, 30))).toBe("2026-12-06");
});

describe("a calendar of work that finished long ago", () => {
  const old = projectSteps([{ id: "a", status: "completed", event_date: "2022-11-29" }, { id: "b", status: "completed", event_date: "2023-05-25" }], TODAY);

  it("leaves today out, so the years since are not the chart", () => {
    expect(todayInView(old, TODAY)).toBe(false);
    expect(stepAxis(old, TODAY, false).days).toBeLessThan(200);
  });

  it("keeps today while anything is open, or the work has only just ended", () => {
    expect(todayInView(projectSteps([{ id: "a", status: "scheduled", event_date: "2022-11-29" }], TODAY), TODAY)).toBe(true);
    expect(todayInView(projectSteps([{ id: "a", status: "completed", event_date: TODAY }], TODAY), TODAY)).toBe(true);
    expect(todayInView([], TODAY)).toBe(true);
  });
});
