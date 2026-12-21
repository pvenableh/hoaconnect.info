/**
 * ProjectSteps: the step list with a chart beside it. What it must never lose:
 * late and undated steps look like what they are, a bar covers its last day,
 * and a drag asks for new dates once without also opening the step.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import ProjectSteps from "../../app/components/projects/ProjectSteps.vue";
import type { ProjectEventRow } from "#core/app/composables/useProjectEvents";
import { projectSteps } from "#core/shared/projects/steps";

const TODAY = "2026-12-16"; // a Wednesday
const PX = 18; // the chart's narrowest day; happy-dom has no widths to spread into

const EVENTS = [
  { id: "done", title: "Get quotes", status: "completed", event_date: "2026-12-01", end_date: "2026-12-04" },
  { id: "late", title: "Pick a roofer", status: "active", event_date: "2026-12-10", end_date: "2026-12-14" },
  {
    id: "next", title: "Order shingles", status: "active", event_date: "2026-12-21", end_date: "2026-12-23",
    duration_days: 3, depends_on: "late", approval: "needs_approval",
    tasks: [{ status: "completed" }, { status: "active" }],
  },
  { id: "point", title: "Delivery", status: "active", event_date: "2027-01-12", end_date: "2027-01-12", duration_days: 1 },
  { id: "undated", title: "Final walk", status: "active" },
] as unknown as ProjectEventRow[];

let wrapper: ReturnType<typeof mount> | undefined;
afterEach(() => wrapper?.unmount());

function view(props: Record<string, unknown> = {}) {
  wrapper = mount(ProjectSteps, {
    props: { steps: projectSteps(EVENTS, TODAY), today: TODAY, canWrite: true, ...props },
    global: { stubs: { Icon: true } },
    attachTo: document.body,
  });
  return wrapper;
}
type View = ReturnType<typeof view>;
const row = (w: View, title: string) => w.findAll("[data-step-row]").find((r) => r.text().includes(title))!;
const mark = (w: View, title: string) => w.findAll("[data-mark]").find((m) => m.attributes("aria-label")!.startsWith(title))!;
const styleOf = (m: ReturnType<typeof mark>) => (m.element as HTMLElement).style;

async function dragBy(w: View, title: string, dx: number, handle = "") {
  const m = mark(w, title);
  await (handle ? m.find(handle) : m).trigger("pointerdown", { clientX: 100, button: 0, pointerId: 1 });
  await m.trigger("pointermove", { clientX: 100 + dx, pointerId: 1 });
  const label = m.find("[data-mark-label]").text();
  await m.trigger("pointerup", { clientX: 100 + dx, pointerId: 1 });
  await m.trigger("click");
  return label;
}

describe("the list", () => {
  it("says late, next, done and no date in words and marks", () => {
    const w = view();
    expect(row(w, "Pick a roofer").text()).toMatch(/^!.*2 days late$/s);
    expect(row(w, "Order shingles").text()).toContain("Next");
    expect(row(w, "Order shingles").text()).toContain("After: Pick a roofer");
    expect(row(w, "Order shingles").text()).toContain("Needs approval");
    expect(row(w, "Order shingles").text()).toContain("1/2");
    expect(row(w, "Get quotes").find("icon-stub").exists()).toBe(true);
    expect(row(w, "Final walk").text()).toContain("No date");
  });

  it("opens a step from its row", async () => {
    const w = view();
    await row(w, "Delivery").trigger("click");
    expect(w.emitted("open")).toEqual([["point"]]);
  });

  it("lights the same row in both halves", async () => {
    const w = view();
    await row(w, "Pick a roofer").trigger("mouseenter");
    expect(w.findAll("[data-lane]").map((l) => l.classes("t-bg-subtle"))).toEqual([false, true, false, false, false]);
  });
});

describe("the chart", () => {
  it("draws a bar through its last day, and one day as a diamond", () => {
    const w = view();
    expect(styleOf(mark(w, "Order shingles")).width).toBe(`${3 * PX}px`);
    expect(mark(w, "Order shingles").find("[data-fill]").attributes("style")).toContain("50%");
    expect(mark(w, "Delivery").find("[data-diamond]").exists()).toBe(true);
    expect(mark(w, "Delivery").find("[data-resize]").exists()).toBe(false);
    expect(w.findAll("[data-link]")).toHaveLength(1);
    expect(w.find("[data-today-label]").text()).toBe("Today");
  });

  it("keeps an undated step reachable", async () => {
    const w = view();
    expect(w.findAll("[data-lane]")).toHaveLength(EVENTS.length);
    await w.find("[data-add-date]").trigger("click");
    expect(w.emitted("open")).toEqual([["undated"]]);
  });

  it("asks for new dates once when dragged, and does not open the step", async () => {
    const w = view();
    expect(await dragBy(w, "Order shingles", PX)).toBe("Dec 22 – 24");
    expect(w.emitted("plan")).toEqual([["next", { start: "2026-12-22", duration: 3 }]]);
    expect(w.emitted("open")).toBeUndefined();
    // The next real click opens it.
    await new Promise((r) => setTimeout(r));
    await mark(w, "Order shingles").trigger("click");
    expect(w.emitted("open")).toEqual([["next"]]);
  });

  it("changes the length from the right edge", async () => {
    const w = view();
    await dragBy(w, "Order shingles", 2 * PX, "[data-resize]");
    expect(w.emitted("plan")).toEqual([["next", { start: "2026-12-21", duration: 5 }]]);
  });

  it("moves a step with the arrow keys and lengthens it with Shift, but never a diamond", async () => {
    const w = view();
    await mark(w, "Order shingles").trigger("keydown", { key: "ArrowRight" });
    await mark(w, "Order shingles").trigger("keydown", { key: "ArrowRight", shiftKey: true });
    await mark(w, "Delivery").trigger("keydown", { key: "ArrowRight", shiftKey: true });
    await mark(w, "Delivery").trigger("keydown", { key: "ArrowRight" });
    expect(w.emitted("plan")).toEqual([
      ["next", { start: "2026-12-22", duration: 3 }],
      ["next", { start: "2026-12-21", duration: 4 }],
      ["point", { start: "2027-01-13", duration: 1 }],
    ]);
  });

  it("does not move anything for someone who can only look", async () => {
    const w = view({ canWrite: false });
    await dragBy(w, "Order shingles", 3 * PX);
    await mark(w, "Order shingles").trigger("keydown", { key: "ArrowRight" });
    expect(w.emitted("plan")).toBeUndefined();
    expect(w.emitted("open")).toEqual([["next"]]);
    expect(w.find("[data-resize]").exists()).toBe(false);
    expect(w.find("[data-add-date]").exists()).toBe(false);
  });
});

describe("simple", () => {
  it("draws thin lines with no icons and no connectors, and still moves a step", async () => {
    const w = view({ simple: true });
    expect(w.findAll("[data-link]")).toHaveLength(0);
    expect(w.findAll("[data-mark-icon]")).toHaveLength(0);
    expect(w.findAll("[data-line]")).toHaveLength(3);
    expect(mark(w, "Delivery").find("[data-diamond]").exists()).toBe(true);
    await dragBy(w, "Order shingles", PX);
    expect(w.emitted("plan")).toEqual([["next", { start: "2026-12-22", duration: 3 }]]);
  });
});

describe("compact", () => {
  it("is the list alone, with today between what has started and what has not", () => {
    const w = view({ compact: true });
    expect(w.find("[data-chart]").exists()).toBe(false);
    const items = w.findAll("ol > li").map((li) => li.text());
    expect(items).toHaveLength(EVENTS.length + 1);
    expect(items[2]).toBe("Today, Dec 16");
    expect(items[1]).toContain("Pick a roofer");
    expect(items[3]).toContain("Order shingles");
  });
});
