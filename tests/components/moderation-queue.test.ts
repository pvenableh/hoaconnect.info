/**
 * Moderation (docs/plan-ux-rollout.md W6.3, sections 2.3 and 2.9): reported
 * comments as swipe rows. Hide (swipe left) and Keep (swipe right) are also in
 * the row's ⋯, on the desk's buttons and in the preview sheet a row opens.
 * Both are instant with a 6 s Undo and written late: Undo inside the window
 * writes nothing, after it the write happens. Reported ideas keep their sheets
 * (a reason the author is told), so their swipes open those.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted } from "vue";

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
  toast: Object.assign((msg: string, opts: any) => toastCalls.push({ msg, opts }), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }),
}));

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("useMemberNames", () => ({ nameOf: (p: any, fb: string) => [p?.first_name, p?.last_name].filter(Boolean).join(" ") || fb }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));

const REPORTS = [
  {
    id: "r1",
    status: "open",
    reason: "spam",
    details: "Selling things",
    date_created: "2026-12-01T10:00:00Z",
    reporter: { id: "u1", first_name: "Ann", last_name: "Lee" },
    comment: { id: "c1", body: "<p>Buy my boat</p>", is_hidden: false, user_created: { id: "u2", first_name: "Bo", last_name: "Kim" } },
  },
  {
    id: "r2",
    status: "open",
    reason: "harassment",
    details: null,
    date_created: "2026-12-02T10:00:00Z",
    reporter: { id: "u3", first_name: "Cy", last_name: "Diaz" },
    comment: { id: "c2", body: "Rude words", is_hidden: false, user_created: { id: "u4", first_name: "Di", last_name: "Ng" } },
  },
];
const listReports = vi.fn(async () => REPORTS.map((r) => ({ ...r })));
const dismiss = vi.fn(async () => {});
const actionHide = vi.fn(async () => {});
vi.stubGlobal("useModeration", () => ({ listReports, dismiss, actionHide }));

const SwipeRow = (await import("~/components/App/SwipeRow.vue")).default;
const SwipeList = (await import("~/components/App/SwipeList.vue")).default;
const ReportRow = (await import("~/components/moderation/ReportRow.vue")).default;
const ModerationQueue = (await import("~/components/moderation/ModerationQueue.vue")).default;

const AppButton = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()),
});
const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const Icon = defineComponent({ setup: () => () => h("i") });
const AppTabLine = defineComponent({ props: ["modelValue", "items", "label"], setup: () => () => h("nav") });
const AppEmptyState = defineComponent({ props: ["title", "description", "icon", "size"], setup: (p) => () => h("p", { "data-empty": "" }, p.title) });
const AppStatusDot = defineComponent({ props: ["tone", "label"], setup: (p) => () => h("span", p.label) });
const AppBottomSheet = defineComponent({
  props: ["open", "title", "description", "confirmDiscard", "size"],
  emits: ["update:open"],
  setup: (p, { slots }) => () =>
    p.open ? h("section", { "data-sheet": "", "aria-label": p.title }, [slots.default?.(), h("footer", slots.footer?.())]) : null,
});

const components = {
  AppSwipeRow: SwipeRow,
  AppSwipeList: SwipeList,
  ModerationReportRow: ReportRow,
  AppButton,
  AppDropdownMenuContent: pass,
  Icon,
  AppTabLine,
  AppEmptyState,
  AppStatusDot,
  AppBottomSheet,
};

beforeEach(() => {
  vi.useFakeTimers();
  toastCalls.length = 0;
  listReports.mockClear();
  dismiss.mockClear();
  actionHide.mockClear();
  window.matchMedia = ((q: string) => ({ matches: q.includes("max-width"), addEventListener() {}, removeEventListener() {} })) as any;
});
afterEach(() => vi.useRealTimers());

async function mountQueue() {
  const w = mount(ModerationQueue as any, { global: { components }, attachTo: document.body });
  await flushPromises();
  return w;
}
const rows = (w: ReturnType<typeof mount>) => w.findAll("[data-testid=moderation-row]");
const row = (w: ReturnType<typeof mount>, id: string) => w.get(`[data-report=${id}]`);

describe("ModerationQueue", () => {
  it("lists open reports as swipe rows: Keep on the leading side, Hide on the trailing, both in the ⋯", async () => {
    const w = await mountQueue();
    expect(rows(w)).toHaveLength(2);
    const r1 = row(w, "r1");
    expect(r1.text()).toContain("Buy my boat");
    expect(r1.text()).toContain("Spam · Bo Kim");
    expect(r1.findAll("[data-testid=swipe-row-menu-item]").map((i) => i.text())).toEqual(["Keep", "Hide"]);
    expect(r1.find("[data-side=leading]").text()).toContain("Keep");
    expect(r1.find("[data-side=trailing]").text()).toContain("Hide");
    w.unmount();
  });

  it("a swipe's Hide leaves the queue at once and holds the write for the 6 s Undo window", async () => {
    const w = await mountQueue();
    await row(w, "r1").get("[data-side=trailing] [data-testid=swipe-row-action]").trigger("click");
    await flushPromises();
    expect(rows(w)).toHaveLength(1);
    expect(toastCalls[0]!.msg).toBe("Comment hidden");
    expect(toastCalls[0]!.opts.duration).toBe(6000);
    await vi.advanceTimersByTimeAsync(5900);
    expect(actionHide).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(actionHide).toHaveBeenCalledTimes(1);
    expect((actionHide.mock.calls[0] as any)[0].id).toBe("r1");
    expect(dismiss).not.toHaveBeenCalled();
    // The list reloads after the write.
    expect(listReports).toHaveBeenCalledTimes(2);
    w.unmount();
  });

  it("Undo inside the window brings the report back and writes nothing", async () => {
    const w = await mountQueue();
    await row(w, "r2").findAll("[data-testid=swipe-row-menu-item]")[1]!.trigger("click");
    await flushPromises();
    expect(rows(w)).toHaveLength(1);
    toastCalls[0]!.opts.action.onClick();
    await flushPromises();
    expect(rows(w)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(7000);
    expect(actionHide).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
    w.unmount();
  });

  it("Keep (the ⋯ or the desk's button) dismisses the report after the window", async () => {
    const w = await mountQueue();
    await row(w, "r1").findAll("[data-testid=swipe-row-menu-item]")[0]!.trigger("click");
    await row(w, "r2").get("[data-testid=moderation-keep]").trigger("click");
    await flushPromises();
    expect(rows(w)).toHaveLength(0);
    expect(toastCalls.map((t) => t.msg)).toEqual(["Comment kept, report closed", "Comment kept, report closed"]);
    expect(dismiss).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(6000);
    expect(dismiss).toHaveBeenCalledTimes(2);
    expect(actionHide).not.toHaveBeenCalled();
    w.unmount();
  });

  it("leaving the page writes what is held at once", async () => {
    const w = await mountQueue();
    await row(w, "r1").get("[data-testid=moderation-hide]").trigger("click");
    w.unmount();
    await flushPromises();
    expect(actionHide).toHaveBeenCalledTimes(1);
  });

  it("tapping a row opens its preview sheet, whose Hide is the same late verb", async () => {
    const w = await mountQueue();
    expect(w.find("[data-sheet]").exists()).toBe(false);
    await row(w, "r1").get("[data-testid=moderation-row-open]").trigger("click");
    const sheet = w.get("[data-testid=moderation-preview]");
    expect(sheet.text()).toContain("Buy my boat");
    expect(sheet.text()).toContain("Comment by Bo Kim");
    expect(sheet.text()).toContain("Reported by Ann Lee");
    expect(sheet.text()).toContain("Selling things");
    await w.get("[data-testid=moderation-preview-hide]").trigger("click");
    await flushPromises();
    expect(w.find("[data-sheet]").exists()).toBe(false);
    expect(rows(w)).toHaveLength(1);
    expect(actionHide).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(6000);
    expect(actionHide).toHaveBeenCalledTimes(1);
    w.unmount();
  });

  it("a report whose comment is already hidden offers only Mark handled", async () => {
    listReports.mockResolvedValueOnce([{ ...REPORTS[0]!, comment: { ...REPORTS[0]!.comment, is_hidden: true } }] as any);
    const w = await mountQueue();
    const r1 = row(w, "r1");
    expect(r1.findAll("[data-testid=swipe-row-menu-item]").map((i) => i.text())).toEqual(["Mark handled"]);
    expect(r1.text()).toContain("Comment hidden");
    w.unmount();
  });
});

describe("IdeasIdeaReportsSection on the Moderation page", () => {
  const prompt = vi.fn(async () => null as string | null);
  const ideas = {
    reports: vi.fn(async () => ({
      open: 1,
      reports: [
        {
          id: "ir1",
          status: "open",
          reason: "spam",
          reasonLabel: "Spam",
          details: "An ad",
          createdAt: "2026-12-01T10:00:00Z",
          idea: { id: "i1", title: "Sell boats at the pool", status: "open", isHidden: false },
          reporter: { id: "u1", name: "Ann Lee" },
          ownIdea: false,
          canDismiss: true,
          resolution: null,
        },
      ],
    })),
    dismissReport: vi.fn(async () => ({})),
    hide: vi.fn(async () => ({})),
  };
  vi.stubGlobal("useIdeas", () => ideas);
  vi.stubGlobal("useConfirm", () => ({ prompt }));
  const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots }) => () => h("a", { href: p.to }, slots.default?.()) });

  it("rows swipe Keep and Hide, each opening its sheet first; a row opens the preview", async () => {
    const Section = (await import("~/components/ideas/IdeaReportsSection.vue")).default;
    const w = mount(Section as any, { global: { components: { ...components, NuxtLink } }, attachTo: document.body });
    await flushPromises();
    const r = w.get("[data-idea-report=ir1]");
    expect(r.findAll("[data-testid=swipe-row-menu-item]").map((i) => i.text())).toEqual(["Keep", "Hide"]);
    await r.findAll("[data-testid=swipe-row-menu-item]")[1]!.trigger("click");
    await flushPromises();
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ title: "Hide this idea from members?", required: true }));
    expect(ideas.hide).not.toHaveBeenCalled();
    await r.get("[data-testid=moderation-row-open]").trigger("click");
    const sheet = w.get("[data-testid=idea-report-preview]");
    expect(sheet.text()).toContain("Sell boats at the pool");
    expect(sheet.text()).toContain("Reported by Ann Lee");
    expect(sheet.get("a").attributes("href")).toBe("/demo/ideas/i1");
    w.unmount();
  });
});
