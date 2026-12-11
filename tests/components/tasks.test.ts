/**
 * My tasks (docs/plan-ux-rollout.md W3.2, section 2.3): each row a swipe row
 * whose verb is Done (Not done on a done task), also on the round check and
 * in the ⋯ menu. Done is instant with a 6 s Undo and written late
 * (useTaskQuickDone): Undo inside the window makes no write.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";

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
const dismiss = vi.fn();
vi.mock("vue-sonner", () => ({
  toast: Object.assign((msg: string, opts: any) => toastCalls.push({ msg, opts }), { error: vi.fn(), success: vi.fn(), dismiss: (id: unknown) => dismiss(id) }),
}));

const fetchMock = vi.fn(async () => ({ ok: true }));
vi.stubGlobal("$fetch", fetchMock);
const openPanel = vi.fn();
vi.stubGlobal("useAppSlideOver", () => ({ open: openPanel }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));

const { useTaskQuickDone } = await import("../../core/app/composables/useTaskQuickDone");
const SwipeRow = (await import("~/components/App/SwipeRow.vue")).default;
const TaskRow = (await import("~/components/Tasks/TaskRow.vue")).default;

const AppButton = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()),
});
const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const Icon = defineComponent({ setup: () => () => h("i") });
const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots, attrs }) => () => h("a", { href: p.to, ...attrs }, slots.default?.()) });

beforeEach(() => {
  vi.useFakeTimers();
  toastCalls.length = 0;
  fetchMock.mockClear();
  openPanel.mockClear();
  window.matchMedia = ((q: string) => ({ matches: q.includes("max-width"), addEventListener() {}, removeEventListener() {} })) as any;
});
afterEach(() => vi.useRealTimers());

const OPEN = { id: "t1", title: "Order the lobby wreath", status: "in_progress", due_date: "2026-12-20" };
const DONE = { id: "t2", title: "Book the hall", status: "completed", date_completed: "2026-12-01T10:00:00Z" };

const mountRow = (task: Record<string, unknown>, done: boolean) =>
  mount(TaskRow as any, {
    props: { task, done },
    global: { components: { AppSwipeRow: SwipeRow, AppButton, AppDropdownMenuContent: pass, Icon, NuxtLink } },
    attachTo: document.body,
  });

describe("TasksTaskRow", () => {
  it("offers Done on an open task: the swipe, the ⋯ menu and the check all ask for it", async () => {
    const w = mountRow(OPEN, false);
    expect(w.findAll("[data-testid=swipe-row-menu-item]").map((i) => i.text())).toEqual(["Done"]);
    expect(w.find("[data-side=leading]").exists()).toBe(true);
    await w.findAll("[data-testid=swipe-row-menu-item]")[0]!.trigger("click");
    await w.get("[data-testid=task-row-check]").trigger("click");
    await flushPromises();
    expect(w.emitted("toggle")).toHaveLength(2);
    expect(w.get("[data-testid=task-row-check]").attributes("aria-label")).toBe("Mark Order the lobby wreath done");
    w.unmount();
  });

  it("offers Not done on a done task, and the title opens the task over the page", async () => {
    const w = mountRow(DONE, true);
    expect(w.findAll("[data-testid=swipe-row-menu-item]").map((i) => i.text())).toEqual(["Not done"]);
    expect(w.text()).toContain("Done Dec 1");
    await w.get("[data-testid=task-row-open]").trigger("click");
    expect(openPanel).toHaveBeenCalledWith("t2");
    w.unmount();
  });
});

describe("useTaskQuickDone", () => {
  const committed = vi.fn();
  beforeEach(() => committed.mockClear());
  const quick = () => useTaskQuickDone({ orgId: "org-1", onCommitted: committed });

  it("shows done at once and writes after the 6 s window", async () => {
    const q = quick();
    q.setDone(OPEN, true);
    expect(q.isDone(OPEN)).toBe(true);
    expect(q.view([OPEN])[0]!.status).toBe("completed");
    expect(toastCalls[0]!.msg).toBe("Done: Order the lobby wreath");
    expect(toastCalls[0]!.opts.duration).toBe(6000);
    await vi.advanceTimersByTimeAsync(5900);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(fetchMock).toHaveBeenCalledWith("/api/org/tasks/t1", { method: "PATCH", body: { orgId: "org-1", status: "completed" } });
    expect(committed).toHaveBeenCalledTimes(1);
  });

  it("Undo inside the window brings the task back and makes no write", async () => {
    const q = quick();
    q.setDone(OPEN, true);
    toastCalls[0]!.opts.action.onClick();
    expect(q.isDone(OPEN)).toBe(false);
    await vi.advanceTimersByTimeAsync(7000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(committed).not.toHaveBeenCalled();
  });

  it("the stack's ⌘Z (undoLast) makes no write either, and has nothing to undo once written", async () => {
    const q = quick();
    q.setDone(OPEN, true);
    dismiss.mockClear();
    expect(q.undoLast()).toBe(true);
    expect(dismiss).toHaveBeenCalledWith(1);
    await vi.advanceTimersByTimeAsync(7000);
    expect(fetchMock).not.toHaveBeenCalled();
    q.setDone(OPEN, true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(q.undoLast()).toBe(false);
  });

  it("checking a task back inside the window cancels the write", async () => {
    const q = quick();
    q.toggle(OPEN);
    q.toggle(OPEN);
    expect(q.isDone(OPEN)).toBe(false);
    await vi.advanceTimersByTimeAsync(7000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Not done on a done task writes in_progress; flush writes what is held at once", async () => {
    const q = quick();
    q.setDone(DONE, false);
    expect(q.view([DONE])[0]!.status).toBe("in_progress");
    await q.flush();
    expect(fetchMock).toHaveBeenCalledWith("/api/org/tasks/t2", expect.objectContaining({ body: { orgId: "org-1", status: "in_progress" }, keepalive: true }));
  });
});
