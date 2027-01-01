import { describe, expect, it } from "vitest";
import { longFinished, projectLanes } from "#core/shared/projects/lanes";

const today = "2026-12-20";
const paint = {
  id: "paint", title: "Hallway repaint", status: "active", start_date: "2026-12-07", due_date: "2026-12-15",
  events: [
    { id: "b", title: "Walk-through", event_date: "2027-01-04" },
    { id: "a", title: "Pick the colours", status: "completed", event_date: "2026-11-11", end_date: "2026-11-17" },
    { id: "c", title: "Someday" },
    { id: "d", title: "Dropped", status: "archived", event_date: "2025-01-01" },
  ],
};

describe("projectLanes", () => {
  it("runs a project's line over its own dates and every step's", () => {
    expect(projectLanes([paint], today)[0]).toMatchObject({ start: "2026-11-11", end: "2027-01-04", dates: "Nov 11 – Jan 4, 2027" });
  });

  it("puts a dot on each dated step's first day, in order; archived steps are left out", () => {
    const [lane] = projectLanes([paint], today);
    expect(lane!.dots.map((d) => [d.id, d.day, d.dates])).toEqual([
      ["a", "2026-11-11", "Nov 11 – 17"],
      ["b", "2027-01-04", "Jan 4, 2027"],
    ]);
    expect([lane!.done, lane!.total]).toEqual([1, 3]);
  });

  it("lists the earliest project first and leaves out one with no date", () => {
    const lanes = projectLanes([{ id: "none", title: "No dates" }, { id: "roof", due_date: "2026-12-01" }, paint], today);
    expect(lanes.map((l) => l.id)).toEqual(["paint", "roof"]);
    expect(lanes[1]).toMatchObject({ start: "2026-12-01", end: "2026-12-01", dots: [], title: "Untitled project" });
  });

  it("names the step a project grew out of", () => {
    expect(projectLanes([{ id: "x", due_date: today, parent_event: { title: "Board vote" } }], today)[0]!.from).toBe("Board vote");
    expect(projectLanes([{ id: "x", due_date: today, parent_event: "e1" }], today)[0]!.from).toBeNull();
  });
});

it("calls a project long finished only when it is completed and well past", () => {
  expect(longFinished({ status: "completed" }, "2023-05-25", "2027-01-01")).toBe(true);
  expect(longFinished({ status: "completed" }, "2026-12-20", "2027-01-01")).toBe(false);
  expect(longFinished({ status: "active" }, "2023-05-25", "2027-01-01")).toBe(false);
});
