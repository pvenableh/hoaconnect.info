/**
 * Projects and teams for admins (docs/plan-ux-rollout.md W11.2). On a phone a
 * project's tasks are swipe rows whose Done is instant with a 6 s Undo and
 * written late (Undo writes nothing); the projects list is grouped rows (the
 * board and timeline stay at the desk); teams are grouped rows with New team
 * in a sheet. The desk keeps its task rows, board and team cards.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, getCurrentInstance, h, nextTick, onBeforeUnmount, onMounted, ref, resolveComponent, toValue, watch } from "vue";
import AppDeskOnly from "../../app/components/App/DeskOnly.vue";
import { useDeskLink } from "../../core/app/composables/useDeskLink";

vi.mock("@/components/ui/dropdown-menu", () => {
  const pass = defineComponent({ setup: (_, { slots }) => () => slots.default?.() });
  return {
    DropdownMenu: pass,
    DropdownMenuTrigger: pass,
    DropdownMenuSeparator: defineComponent({ setup: () => () => h("hr") }),
    DropdownMenuItem: defineComponent({
      emits: ["select"],
      inheritAttrs: false,
      setup(_, { slots, attrs, emit }) {
        return () => h("div", { role: "menuitem", ...attrs, onClick: () => emit("select") }, slots.default?.());
      },
    }),
  };
});

const toastCalls: { msg: string; opts: any }[] = [];
vi.mock("vue-sonner", () => ({
  toast: Object.assign((msg: string, opts: any) => toastCalls.push({ msg, opts }), { error: vi.fn(), success: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
}));

const phone = ref(true);
const fetchMock = vi.fn(async (..._a: any[]) => ({ ok: true }));
const { toggleComplete, update, TASKS } = vi.hoisted(() => ({
  toggleComplete: vi.fn(async () => {}),
  update: vi.fn(async () => {}),
  TASKS: [
    { id: "t1", title: "Get three quotes", status: "in_progress", parent_task: null, due_date: "2099-02-01", assigned_to: [{ directus_users_id: { id: "u1", first_name: "Terry" } }] },
    { id: "t2", title: "Call the roofer", status: "in_progress", parent_task: "t1" },
    { id: "t3", title: "Book the crane", status: "completed", parent_task: null },
  ],
}));
vi.stubGlobal("$fetch", fetchMock);
for (const [k, v] of Object.entries({ onMounted, onBeforeUnmount, getCurrentInstance, nextTick, toValue, watch })) vi.stubGlobal(k, v);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useDeskLink", useDeskLink);
vi.stubGlobal("useState", (_k: string, init: () => unknown) => ref(init()));
vi.stubGlobal("useAppSlideOver", () => ({ open: vi.fn() }));
vi.stubGlobal("flipPayloadFrom", () => undefined);
vi.stubGlobal("useRoute", () => ({ query: {}, params: {} }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}`, navigateToOrg: vi.fn() }));
vi.stubGlobal("useMemberNames", () => ({ nameOf: (u: any) => u?.first_name ?? "" }));
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));

vi.mock("#core/app/composables/useTasks", async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    useTasks: () => ({ ...real.useTasks(), list: async () => TASKS.map((t) => ({ ...t })), create: vi.fn(), toggleComplete, update }),
  };
});
const { useTaskQuickDone } = await import("../../core/app/composables/useTaskQuickDone");
vi.stubGlobal("useTaskQuickDone", useTaskQuickDone);

const TaskList = (await import("~/components/projects/TaskList.vue")).default;
const TaskItem = (await import("~/components/projects/TaskItem.vue")).default;
const TaskRow = (await import("~/components/Tasks/TaskRow.vue")).default;
const SwipeRow = (await import("~/components/App/SwipeRow.vue")).default;
const SwipeList = (await import("~/components/App/SwipeList.vue")).default;
const AppGroupedRow = (await import("~/components/App/GroupedRow.vue")).default;

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots, attrs }) => () => h("a", { href: p.to, ...attrs }, slots.default?.()) });
const AppGroupedList = defineComponent({ inheritAttrs: false, props: ["as"], setup: (p, { slots, attrs }) => () => h(p.as ?? "div", attrs, slots.default?.()) });
const AppBottomSheet = defineComponent({
  props: ["open", "title", "detents", "size"],
  emits: ["update:open"],
  setup: (p, { slots }) => () => (p.open ? h("section", { class: "sheet", "data-title": p.title }, slots.default?.()) : null),
});
const field = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("input", { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const components = { AppDeskOnly,
  AppSwipeList: SwipeList, AppSwipeRow: SwipeRow, TasksTaskRow: TaskRow, ProjectsTaskItem: TaskItem,
  AppButton, AppDropdownMenuContent: pass(), Icon: pass("i"), NuxtLink, AppGroupedList, AppGroupedRow, AppBottomSheet,
  AppInput: field, Label: pass("label"),
};

beforeEach(() => {
  phone.value = true;
  toastCalls.length = 0;
  fetchMock.mockClear();
  toggleComplete.mockClear();
  update.mockClear();
  window.matchMedia = ((q: string) => ({ matches: q.includes("max-width"), addEventListener() {}, removeEventListener() {} })) as any;
});
afterEach(() => vi.useRealTimers());

const mountList = async () => {
  const w = mount(TaskList as any, { props: { project: "p1" }, global: { components }, attachTo: document.body });
  await flushPromises();
  return w;
};

describe("a project's tasks on a phone", () => {
  it("are swipe rows in reading order, subtasks indented, with Done and Not done", async () => {
    const w = await mountList();
    const list = w.get("[data-testid=task-swipe-list]");
    const rows = list.findAll("[data-testid=task-row]");
    expect(rows.map((r) => r.find(".type-card").text())).toEqual(["Get three quotes", "Call the roofer", "Book the crane"]);
    expect(rows.map((r) => r.findAll("[data-testid=swipe-row-menu-item]").map((i) => i.text()).join())).toEqual(["Done", "Done", "Not done"]);
    // Who has it, where someone does.
    expect(rows.map((r) => r.find(".type-meta").text())).toEqual(["Due Feb 1 · Terry", "No due date", "Done"]);
    expect(w.findAllComponents(TaskItem)).toHaveLength(0);
    w.unmount();
  });

  it("Done shows at once, writes after the 6 s window, and Undo inside it writes nothing", async () => {
    vi.useFakeTimers();
    const w = await mountList();
    await w.findAll("[data-testid=task-row-check]")[0]!.trigger("click");
    expect(w.findAll("[data-testid=task-row-check]")[0]!.attributes("aria-pressed")).toBe("true");
    expect(toastCalls.at(-1)?.msg).toBe("Done: Get three quotes");
    toastCalls.at(-1)!.opts.action.onClick();
    await vi.advanceTimersByTimeAsync(7000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(toggleComplete).not.toHaveBeenCalled();

    await w.findAll("[data-testid=task-row-check]")[0]!.trigger("click");
    await vi.advanceTimersByTimeAsync(6500);
    expect(fetchMock).toHaveBeenCalledWith("/api/org/tasks/t1", expect.objectContaining({ method: "PATCH", body: expect.objectContaining({ status: "completed" }) }));
    w.unmount();
  });
});

describe("a project's tasks at the desk", () => {
  it("keep the tree rows with the immediate check", async () => {
    phone.value = false;
    const w = await mountList();
    expect(w.find("[data-testid=task-swipe-list]").exists()).toBe(false);
    expect(w.findAllComponents(TaskItem).length).toBeGreaterThanOrEqual(2);
    w.unmount();
  });

  it("the check marks an open task completed, and a done one back open", async () => {
    phone.value = false;
    const w = await mountList();
    const items = w.findAllComponents(TaskItem);
    items[0]!.vm.$emit("toggle", items[0]!.props("node"));
    await flushPromises();
    expect(update).toHaveBeenCalledWith("t1", { status: "completed" });
    const done = w.findAllComponents(TaskItem).find((i) => i.props("node").id === "t3")!;
    done.vm.$emit("toggle", done.props("node"));
    await flushPromises();
    expect(update).toHaveBeenCalledWith("t3", { status: "in_progress" });
    w.unmount();
  });
});

describe("teams", () => {
  const teams = [
    { id: "tm1", name: "Landscaping", domain: "grounds" },
    { id: "tm2", name: "Social", domain: "none" },
  ];
  vi.stubGlobal("useTeams", () => ({
    listAllTeams: vi.fn(async () => teams),
    listAllMembers: vi.fn(async () => [{ id: "r1", team: "tm1", user: "u1", member: { first_name: "Ava" } }]),
    addTeam: vi.fn(async () => ({})),
    setTeamDomain: vi.fn(),
    deleteTeam: vi.fn(),
    addTeamMember: vi.fn(),
    removeTeamMember: vi.fn(),
    teamId: (m: any) => m.team,
    memberUserId: (m: any) => m.user,
  }));
  vi.stubGlobal("useDirectusItems", () => ({ list: vi.fn(async () => []) }));

  const mountTeams = async () => {
    const TeamManager = (await import("~/components/teams/TeamManager.vue")).default;
    const w = mount(TeamManager as any, { global: { components }, attachTo: document.body });
    await flushPromises();
    return w;
  };

  it("on a phone are rows that open the team page, with New team in a sheet", async () => {
    fetchMock.mockResolvedValueOnce({ open: [] } as any);
    const w = await mountTeams();
    const rows = w.findAll("[data-testid=team-row]");
    expect(rows.map((r) => r.find(".type-card").text())).toEqual(["Landscaping", "Social"]);
    expect(rows[0]!.attributes("href")).toBe("/demo/admin/teams/tm1");
    expect(rows[0]!.find(".type-meta").text()).toContain("1 member");
    expect(w.find(".sheet").exists()).toBe(false);
    await w.get("[data-testid=team-new-phone]").trigger("click");
    expect(w.get(".sheet").attributes("data-title")).toBe("New team");
    expect(w.find("select").exists()).toBe(true);
    w.unmount();
  });

  it("at the desk keep their cards with the create form and the add-member row", async () => {
    phone.value = false;
    fetchMock.mockResolvedValueOnce({ open: [] } as any);
    const w = await mountTeams();
    expect(w.findAll("[data-testid=team-row]")).toHaveLength(0);
    expect(w.text()).toContain("Create a team");
    expect(w.text()).toContain("Add a member…");
    w.unmount();
  });
});
