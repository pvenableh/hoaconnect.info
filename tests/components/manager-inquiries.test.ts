/**
 * manage/inquiries on the staff queue (docs/plan-ux-rollout.md W7.3): the
 * same RequestsRequestQueue admins have (tabs with counts, the swipe twins,
 * selection), with rows opening the inquiry's page (no slide-over) and no
 * board; New violation stays the page's sheet. Assign and Close write
 * through the inquiries routes, which a helper holding the area passes.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mount } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref } from "vue";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }) }));
vi.stubGlobal("$fetch", vi.fn());
vi.stubGlobal("useNotifyEvent", () => ({ announce: vi.fn() }));
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "me" }) }));
// A phone, not a desk: below 768 px, below 1024 px.
vi.stubGlobal("useMediaQuery", (q: string) => ref(q.includes("max-width")));
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));
vi.stubGlobal("useRequestQueueActions", (await import("../../core/app/composables/useRequestQueueActions")).useRequestQueueActions);
vi.stubGlobal("useLongPress", () => ({}));
vi.mock("#core/app/composables/useLongPress", () => ({
  useLongPress: () => ({ onPointerdown: () => {}, onPointermove: () => {}, onPointerup: () => {}, onPointercancel: () => {}, onClickCapture: () => {}, onContextmenu: () => {} }),
}));

const RequestQueue = (await import("../../app/components/requests/RequestQueue.vue")).default;

const pass = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppTabLine = defineComponent({
  props: ["items", "modelValue", "label"],
  setup: (p, { attrs }) => () => h("div", { ...attrs, "data-label": p.label }, p.items.map((i: any) => h("span", { class: "tab" }, `${i.label}${i.count ? ` ${i.count}` : ""}`))),
});
const RequestsRequestList = defineComponent({
  props: ["requests", "panel", "queue", "swipe", "selecting", "selected"],
  setup: (p) => () =>
    h(
      "ul",
      { class: "list", "data-panel": String(!!p.panel) },
      p.requests.map((r: any) => h("li", { "data-swipe": [...p.swipe(r).leading, ...p.swipe(r).trailing].map((a: any) => a.label).join(",") }, r.title)),
    ),
});

const rows = [
  { id: "a", title: "Leak", type: "maintenance", status: "open", metadata: { workflow_state: "open" }, assigned_to: { id: "me" }, date_created: "2026-12-10T00:00:00Z" },
  { id: "b", title: "Bins", type: "violation", status: "waiting", metadata: { workflow_state: "cure_period" }, date_created: "2026-11-01T00:00:00Z" },
  { id: "c", title: "Done", type: "complaint", status: "closed", metadata: { workflow_state: "closed" }, date_created: "2026-10-01T00:00:00Z" },
];

const mountIt = (props: Record<string, any> = {}) =>
  mount(RequestQueue, {
    props: { requests: rows, basePath: "/demo/manage/inquiries", orgId: "org", ...props },
    global: {
      components: {
        AppTabLine,
        RequestsRequestList,
        RequestsRequestBoard: pass("section"),
        RequestsAssignSheet: pass("div"),
        AppFilterSheet: pass("div"),
        AppSelectionBar: pass("div"),
        AppButton: pass("button"),
        Select: pass("div"),
        AppSelectTrigger: pass("div"),
        AppSelectContent: pass("div"),
        SelectItem: pass("div"),
        SelectValue: pass("span"),
        Label: pass("label"),
      },
    },
  });

describe("RequestsRequestQueue as manage/inquiries uses it", () => {
  it("counts Open, Mine and Waiting, oldest past SLA first, with Assign and Close on each open row", () => {
    const w = mountIt();
    expect(w.get("[data-testid=requests-tabs]").findAll(".tab").map((t) => t.text())).toEqual(["Open 2", "Mine 1", "Waiting 1"]);
    expect(w.findAll(".list li").map((li) => [li.text(), li.attributes("data-swipe")])).toEqual([
      ["Bins", "Assign,Close"],
      ["Leak", "Assign,Close"],
    ]);
    expect(w.get(".list").attributes("data-panel")).toBe("false");
  });

  it("has no board or view switch without `board`, and none below 1024 px with it", () => {
    expect(mountIt().find("[data-testid=requests-view]").exists()).toBe(false);
    const admin = mountIt({ board: true, panel: true });
    expect(admin.find("section").exists()).toBe(false);
    expect(admin.get(".list").attributes("data-panel")).toBe("true");
  });

  it("offers Select for the page header on a phone", () => {
    const w = mountIt();
    expect((w.vm as any).selectItem.map((i: any) => i.label)).toEqual(["Select"]);
  });
});

describe("manage/inquiries", () => {
  const src = readFileSync(join(__dirname, "../../app/pages/[slug]/manage/inquiries/index.vue"), "utf8");
  it("lists through the queue without the slide-over or the board, and keeps New violation as a sheet", () => {
    expect(src).toMatch(/<RequestsRequestQueue\s+ref="queueRef"/);
    expect(src).not.toMatch(/<RequestsRequestQueue[^>]*\b(panel|board)\b/);
    expect(src).toContain('title="New violation"');
    expect(src).toContain(':more="queueRef?.selectItem?.length ? queueRef.selectItem : undefined"');
  });
});
