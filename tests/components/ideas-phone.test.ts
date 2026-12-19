/**
 * Ideas on a phone (docs/plan-ux-rollout.md W4.1): the board and "Your ideas"
 * as grouped rows with support as the row's trailing control, the filters as
 * one Filter button and sheet with applied filters as removable chips, and the
 * board's verbs handed to the idea page's ⋯ menu instead of buttons in the panel.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { IDEA_STATUS_TONE } from "#core/shared/ideas/status";
import IdeaRow from "~/components/ideas/IdeaRow.vue";
import IdeaFilters from "~/components/ideas/IdeaFilters.vue";
import IdeaBoard from "~/components/ideas/IdeaBoard.vue";
import { SegmentedStandIn } from "../helpers/stand-ins";

const support = vi.fn(async () => ({ supported: true, supportCount: 4 }));
const ideasApi = {
  support,
  withdrawSupport: vi.fn(async () => ({ supported: false, supportCount: 3 })),
  supporters: vi.fn(async () => ({ supporters: [] })),
  setStatus: vi.fn(),
  putToVote: vi.fn(),
  linkProject: vi.fn(),
  hide: vi.fn(),
  unhide: vi.fn(),
};
vi.stubGlobal("useIdeas", () => ideasApi);
vi.stubGlobal("useConfirm", () => ({ prompt: vi.fn(async () => null), confirm: vi.fn(async () => false) }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}`, navigateToOrg: vi.fn() }));
vi.stubGlobal("useDecisionsBase", () => ({ editor: (id: string) => `/decisions/${id}/edit`, page: (id: string) => `/decisions/${id}` }));
vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("#core/app/composables/useProjects", () => ({ useProjects: () => ({ list: async () => [] }) }));

beforeEach(() => support.mockClear());

const pass = (tag: string) =>
  defineComponent({
    inheritAttrs: false,
    setup(_, { slots, attrs }) {
      return () => h(tag, { ...attrs }, slots.default?.());
    },
  });
const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots, attrs }) => () => h("a", { href: p.to, ...attrs }, slots.default?.()) });
const AppStatusDot = defineComponent({ props: ["tone", "label"], setup: (p) => () => h("span", { class: "dot", "data-tone": p.tone }, p.label) });
const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("div", { "data-sheet": p.title }, [slots.default?.(), slots.footer?.()]) : null),
});
const Icon = defineComponent({ setup: () => () => h("i") });
const components = {
  NuxtLink,
  AppStatusDot,
  AppBottomSheet,
  Icon,
  AppButton: pass("button"),
  Select: pass("div"),
  AppSelectTrigger: pass("div"),
  AppSelectContent: pass("div"),
  SelectItem: pass("div"),
  SelectValue: pass("span"),
  Label: pass("label"),
  AppSegmentedControl: SegmentedStandIn,
  IdeasIdeaStatusChip: pass("span"),
};

const idea = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  title: "A bench by the pond",
  body: "Somewhere to sit.",
  status: "submitted",
  categoryLabel: "Grounds",
  commentCount: 2,
  supportCount: 3,
  supported: false,
  mine: false,
  isHidden: false,
  authorLabel: "A neighbour",
  dateCreated: "2026-12-01T10:00:00Z",
  ...over,
});

const SupportButton = (await import("~/components/ideas/IdeaSupportButton.vue")).default;
const mountRow = (over: Record<string, unknown> = {}, canSubmit = true) =>
  mount(IdeaRow, {
    props: { idea: idea(over) as any, to: "/demo/ideas/i1", canSubmit },
    global: { components: { ...components, IdeasIdeaSupportButton: SupportButton } },
  });

describe("IdeasIdeaRow", () => {
  it("links the row, puts status as a dot and one meta line", () => {
    const w = mountRow({ status: "under_review" });
    const link = w.get("li[data-record-row] > a");
    expect(link.attributes("href")).toBe("/demo/ideas/i1");
    expect(link.get(".dot").attributes("data-tone")).toBe("warn");
    expect(link.text()).toContain("Grounds · 2 comments · A neighbour");
  });

  it("keeps support one tap away, beside the link, not inside it", async () => {
    const w = mountRow();
    const btn = w.get("[data-testid=idea-support]");
    expect(w.get("a").find("[data-testid=idea-support]").exists()).toBe(false);
    expect(btn.attributes("aria-label")).toContain("Support this idea. 3 supporters.");
    await btn.trigger("click");
    await flushPromises();
    expect(support).toHaveBeenCalledWith("i1");
    expect(w.emitted("supportChanged")?.[0]).toEqual([{ supported: true, supportCount: 4 }]);
  });

  it("shows only the count on your own idea or a closed one", () => {
    for (const over of [{ mine: true }, { status: "done" }, { isHidden: true }]) {
      const w = mountRow(over);
      expect(w.find("[data-testid=idea-support]").exists()).toBe(false);
      expect(w.get("[data-testid=idea-support-count]").attributes("aria-label")).toBe("3 supporters");
    }
  });
});

describe("IdeasIdeaFilters", () => {
  const mountFilters = (category = "all", status = "all") =>
    mount(IdeaFilters, {
      props: {
        all: "all",
        category,
        status,
        sort: "new",
        categoryItems: [{ value: "c1", label: "Grounds" }],
        statusItems: [{ value: "voting", label: "Put to a vote" }],
        sortItems: [{ value: "new", label: "Newest" }],
        "onUpdate:category": () => {},
        "onUpdate:status": () => {},
      } as any,
      global: { components },
    });

  it("shows no chip until a filter is applied", () => {
    expect(mountFilters().findAll("[data-testid^=ideas-chip-]")).toHaveLength(0);
  });

  it("shows each applied filter as a chip that removes it", async () => {
    const w = mountFilters("c1", "voting");
    expect(w.get("[data-testid=ideas-chip-category]").text()).toBe("Grounds");
    expect(w.get("[data-testid=ideas-chip-status]").text()).toBe("Put to a vote");
    await w.get("[data-testid=ideas-chip-status]").trigger("click");
    expect(w.emitted("update:status")?.[0]).toEqual(["all"]);
    expect(w.emitted("update:category")).toBeUndefined();
  });

  it("opens a sheet with category, status and sort, and clears from it", async () => {
    const w = mountFilters("none");
    expect(w.get("[data-testid=ideas-chip-category]").text()).toBe("No category");
    expect(w.find("[data-testid=ideas-filter-sheet]").exists()).toBe(false);
    await w.get("[data-testid=ideas-filter-open]").trigger("click");
    for (const t of ["ideas-sheet-category", "ideas-sheet-status", "ideas-sheet-sort"]) expect(w.find(`[data-testid=${t}]`).exists()).toBe(true);
    await w.get("[data-testid=ideas-filter-clear]").trigger("click");
    expect(w.emitted("update:category")?.[0]).toEqual(["all"]);
    expect(w.emitted("update:status")).toBeUndefined(); // already "all"
  });
});

describe("IdeasIdeaBoard verbs", () => {
  const detail = (over: Record<string, unknown> = {}, can: Record<string, unknown> = {}) => ({
    idea: { ...idea(), decision: null, project: null, ...over },
    images: [],
    history: [],
    can: { nextStatuses: ["under_review", "declined"], canStartProject: true, ...can },
  });
  const verbsOf = (d: any) => {
    const w = mount(IdeaBoard, { props: { detail: d }, global: { components } });
    return { w, verbs: (w.vm as any).verbs as { label: string; danger?: boolean }[] };
  };

  it("hands status moves, put to a vote and hide to the page's ⋯, not as panel buttons", () => {
    const { w, verbs } = verbsOf(detail());
    expect(verbs.map((v) => v.label)).toEqual(["Start reviewing", "Decline", "Put to a poll", "Put to a ballot", "Hide from members"]);
    expect(verbs.find((v) => v.label === "Decline")?.danger).toBe(true);
    for (const t of ["idea-status-under_review", "idea-put-to-vote", "idea-hide"]) expect(w.find(`[data-testid=${t}]`).exists()).toBe(false);
  });

  it("offers Start a project once approved, leaves out a vote move until its decision opens, and Show again when hidden", () => {
    expect(verbsOf(detail({ status: "approved" }, { nextStatuses: ["voting", "done"] })).verbs.map((v) => v.label)).toEqual([
      "Mark done",
      "Put to a poll",
      "Put to a ballot",
      "Start a project",
      "Hide from members",
    ]);
    expect(verbsOf(detail({ isHidden: true }, { nextStatuses: [] })).verbs.map((v) => v.label)).toEqual(["Show to members again"]);
  });
});

describe("IDEA_STATUS_TONE", () => {
  it("reads like the status chip", () => {
    expect(IDEA_STATUS_TONE).toEqual({ submitted: "neutral", under_review: "warn", voting: "info", approved: "good", declined: "bad", done: "good" });
  });
});
