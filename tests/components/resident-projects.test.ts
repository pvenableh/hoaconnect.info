/**
 * Projects, the residents' view (docs/plan-ux-rollout.md W4.2): grouped by
 * status with a dot, the target date and Overdue on one meta line, each row the
 * record link; the record's fields as grouped rows and its timeline collapsed
 * to three steps with "Show all".
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, Suspense } from "vue";
import {
  projectGroups,
  projectMeta,
  projectStatusLabel,
  projectTone,
  timelineWindow,
} from "../../core/shared/projects/resident-view";
import { EmptyStandIn, GroupedFieldStandIn } from "../helpers/stand-ins";

const today = "2026-12-11";

describe("resident-view helpers", () => {
  it("tones: overdue is bad, on hold warns, active is ok, the rest quiet", () => {
    expect(projectTone({ status: "active", due_date: "2026-12-01" }, today)).toBe("bad");
    expect(projectTone({ status: "on_hold" }, today)).toBe("warn");
    expect(projectTone({ status: "active", due_date: "2027-01-01" }, today)).toBe("ok");
    expect(projectTone({ status: "completed", due_date: "2026-01-01" }, today)).toBe("neutral");
    expect(projectTone({ status: null }, today)).toBe("neutral");
    expect(projectStatusLabel({ status: "active", due_date: "2026-12-01" }, today)).toBe("Active, overdue");
  });

  it("meta is the target date, with Overdue when past", () => {
    expect(projectMeta({ status: "active", due_date: "2026-12-01" }, today)).toBe("Target Dec 1, 2026 · Overdue");
    expect(projectMeta({ status: "planning", due_date: "2027-03-01" }, today)).toBe("Target Mar 1, 2027");
    expect(projectMeta({ status: "on_hold", due_date: "2026-12-01" }, today)).toBe("Target Dec 1, 2026");
    expect(projectTone({ status: "on_hold", due_date: "2026-12-01" }, today)).toBe("warn");
    expect(projectMeta({ status: "planning" }, today)).toBe("");
  });

  it("groups Active first and leaves empty groups out", () => {
    const g = projectGroups([
      { id: "a", status: "planning" },
      { id: "b", status: "active" },
      { id: "c", status: null },
    ]);
    expect(g.map((x) => [x.label, x.projects.map((p) => p.id)])).toEqual([
      ["Active", ["b"]],
      ["Planning", ["a", "c"]],
    ]);
  });

  it("the timeline window starts at the last completed step", () => {
    const ev = (status: string, id: string) => ({ id, status });
    const five = [ev("completed", "1"), ev("completed", "2"), ev("planned", "3"), ev("planned", "4"), ev("planned", "5")];
    expect(timelineWindow(five).shown.map((e) => e.id)).toEqual(["2", "3", "4"]);
    expect(timelineWindow(five).hidden).toBe(2);
    expect(timelineWindow(five.map((e) => ({ ...e, status: "planned" }))).shown.map((e) => e.id)).toEqual(["1", "2", "3"]);
    expect(timelineWindow(five.map((e) => ({ ...e, status: "completed" }))).shown.map((e) => e.id)).toEqual(["3", "4", "5"]);
    expect(timelineWindow(five.slice(0, 3)).hidden).toBe(0);
  });
});

// ── The pages ────────────────────────────────────────────────────────────────
const projects = [
  { id: "p1", title: "Roof", status: "active", due_date: "2020-01-01" },
  { id: "p2", title: "Lobby", status: "planning", due_date: null },
];
const project = { id: "p1", title: "Roof", status: "active", due_date: "2020-01-01", description: "New roof", idea: { id: "i1", title: "Fix the roof" } };
const events = ["completed", "completed", "planned", "planned", "planned"].map((status, i) => ({
  id: `e${i}`,
  title: `Step ${i}`,
  status,
  type: "phase",
  event_date: `2026-0${i + 1}-01`,
  approval: i === 2 ? "needs_approval" : null,
}));

const paper = vi.hoisted(() => ({ may: false }));
vi.mock("~/components/projects/paper-wizard-access", () => ({ usePaperWizardAccess: () => ({ may: { value: paper.may }, mayOn: () => paper.may }) }));
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useRoute", () => ({ params: { id: "p1" } }));
vi.stubGlobal("useAsyncData", async (key: string) => ({
  data: ref(key.startsWith("member-projects") ? projects : key.startsWith("member-project-events") ? events : project),
  status: ref("success"),
}));
vi.mock("#core/app/composables/useProjects", () => ({ useProjects: () => ({ list: vi.fn(), getOne: vi.fn() }) }));
vi.mock("#core/app/composables/useProjectEvents", () => ({
  useProjectEvents: () => ({ list: vi.fn() }),
  EVENT_TYPE_META: { phase: { label: "Phase", icon: "lucide:layers" } },
}));

const { default: ProjectsIndex } = await import("../../app/pages/[slug]/projects/index.vue");
const { default: ProjectRecord } = await import("../../app/pages/[slug]/projects/[id].vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppPageHeader = defineComponent({
  props: ["title", "facts", "backTo"],
  setup: (p) => () => h("header", { "data-title": p.title, "data-back": p.backTo }, (p.facts ?? []).map((f: any) => `${f.value} ${f.noun}`).join(" · ")),
});
const AppGroupedRow = defineComponent({
  props: ["title", "meta", "to", "status", "statusLabel"],
  setup: (p) => () => h("a", { href: p.to, "data-status": p.status, "aria-label": p.statusLabel }, [p.title, " | ", p.meta]),
});
const AppGroupedField = GroupedFieldStandIn;
const AppGroupedList = defineComponent({ props: ["as"], setup: (p, { slots }) => () => h(p.as ?? "div", slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const CommentsCommentThread = defineComponent({
  props: ["targetCollection", "targetId", "organizationId", "isMember", "isBoard", "title"],
  setup: (p) => () => h("section", { "data-thread": `${p.targetCollection}:${p.targetId}`, "data-org": p.organizationId, "data-member": String(p.isMember), "data-board": String(!!p.isBoard) }),
});

async function mountPage(Page: any) {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(Page) }) }), {
    global: {
      components: {
        PageContainer: pass(), AppPageHeader, AppGroupedList, AppGroupedRow, AppGroupedField, AppButton,
        AppEmptyState: EmptyStandIn, NuxtLink: pass("a"), Icon: pass("i"), CommentsCommentThread,
      },
    },
  });
  await flushPromises();
  return w;
}

describe("projects/index", () => {
  it("lists projects by status, each row the record link with a dot and the target", async () => {
    const w = await mountPage(ProjectsIndex);
    expect(w.findAll("[data-testid=projects-group] h2").map((x) => x.text())).toEqual(["Active", "Planning"]);
    const rows = w.findAll("[data-testid=project-row]");
    expect(rows[0]!.attributes("href")).toBe("/demo/projects/p1");
    expect(rows[0]!.attributes("data-status")).toBe("bad");
    expect(rows[0]!.attributes("aria-label")).toBe("Active, overdue");
    expect(rows[0]!.text()).toContain("Target Jan 1, 2020 · Overdue");
    expect(w.get("header").text()).toBe("2 projects · 1 active · 1 overdue");
    expect(w.find("button").exists()).toBe(false);
  });
});

describe("projects/[id]", () => {
  it("lists the phases it is sent and leads back to its project, with no section when there are none", async () => {
    const bare = await mountPage(ProjectRecord);
    expect(bare.find("[data-testid=project-phases]").exists()).toBe(false);
    Object.assign(project, { children: [{ id: "f1", title: "Windows", status: "completed" }, { id: "f2", title: "Dropped", status: "archived" }], parent_project: { id: "whole", title: "Big Repair" } });
    try {
      const w = await mountPage(ProjectRecord);
      expect(w.findAll("[data-testid=project-phases] a").map((a) => a.attributes("href"))).toEqual(["/demo/projects/f1"]);
      expect(w.get("header").attributes("data-back")).toBe("/demo/projects/whole");
      expect(w.get("[data-testid=project-phase-of]").text()).toContain("Big Repair");
    } finally {
      for (const k of ["children", "parent_project"]) delete (project as Record<string, unknown>)[k];
    }
  });

  it("has the project's one thread, as a member: no internal notes, no moderation (docs/comment-rules.md)", async () => {
    const w = await mountPage(ProjectRecord);
    const thread = w.get("[data-testid=project-thread] [data-thread]");
    expect(thread.attributes("data-thread")).toBe("hoa_projects:p1");
    expect(thread.attributes("data-org")).toBe("org1");
    expect(thread.attributes("data-member")).toBe("true");
    expect(thread.attributes("data-board")).toBe("false");
  });

  it("shows the fields as grouped rows and three timeline steps, Show all for the rest", async () => {
    vi.useFakeTimers({ now: new Date("2026-03-20T12:00:00"), toFake: ["Date"] });
    const w = await mountPage(ProjectRecord);
    vi.useRealTimers();
    expect(w.get("header").attributes("data-title")).toBe("Roof");
    expect(w.get("header").attributes("data-back")).toBe("/demo/projects");
    expect(w.get("[data-label=Status]").text()).toContain("Active");
    expect(w.get("[data-testid=project-target]").text()).toContain("Overdue");
    expect(w.get("[data-testid=project-from-idea] a").text()).toBe("Fix the roof");
    expect(w.findAll("[data-testid=project-event]").map((e) => e.find(".type-card").text())).toEqual(["Step 1", "Step 2", "Step 3"]);
    // Each step says where it stands: done, late, and the one coming up.
    expect(w.findAll("[data-testid=project-event]").map((e) => e.find(".type-meta").text())).toEqual([
      "Done · Feb 1",
      "19 days late · Mar 1 · Pending approval",
      "Next · Apr 1",
    ]);
    expect(w.findAll("[data-testid=project-event] .status-dot").map((e) => e.attributes("aria-label"))).toEqual(["Done", "19 days late", "Next"]);
    await w.get("[data-testid=project-timeline-toggle]").trigger("click");
    expect(w.findAll("[data-testid=project-event]")).toHaveLength(5);
    expect(w.get("[data-testid=project-timeline-toggle]").text()).toBe("Show less");
  });
});
