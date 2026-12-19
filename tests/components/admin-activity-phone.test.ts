/**
 * Admin Activity (docs/plan-ux-rollout.md W11.3, 2.9 "Tables"): the recent
 * activity is a table at the desk (who, event, page or file, when) and the
 * table's phone row below 640 px: who and when, then the event and what it
 * touched. On a phone the window and the type fold into one Filter sheet with
 * chips, and the four figures fold behind a row. The desk keeps both segmented
 * controls and the figures in the open. One request either way.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, Suspense } from "vue";
import { EmptyStandIn } from "../helpers/stand-ins";

vi.mock("@unovis/vue", () => ({ VisXYContainer: {}, VisLine: {}, VisAxis: {}, VisArea: {} }));
vi.mock("~/components/ui/chart", () => ({ ChartContainer: {} }));

const activity = [
  { id: "a1", event_type: "page_view", path: "/demo/documents", label: null, date_created: "2026-12-10T15:04:00Z", member: { first_name: "Pat", last_name: "Lee" } },
  { id: "a2", event_type: "download", path: null, label: "Budget 2027.pdf", date_created: "2026-12-09T10:00:00Z", member: { first_name: "Sam", last_name: "Ortiz" } },
];
const fetchMock = vi.fn(async (_url: string, _o: any) => ({ activity, scope: "all" }));

const phone = ref(true);
const compact = ref(true);
vi.stubGlobal("onMounted", (await import("vue")).onMounted);
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));

const { default: ActivityPage } = await import("../../app/components/pages/AdminActivityPage.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const header: { actions?: boolean } = {};
const AppPageHeader = defineComponent({
  props: ["title", "description"],
  setup: (p, { slots }) => () => {
    header.actions = !!slots.actions;
    return h("header", [h("h1", p.title), slots.actions?.()]);
  },
});
const AppSegmentedControl = defineComponent({
  props: ["modelValue", "items", "label"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () =>
    h("div", { class: "seg", "data-label": p.label }, p.items.map((i: any) =>
      h("button", { type: "button", "data-value": i.value, onClick: () => emit("update:modelValue", i.value) }, i.label))),
});
const filter: { chips?: any[] } = {};
const AppFilterSheet = defineComponent({
  props: ["open", "title", "chips"],
  emits: ["update:open", "remove", "clear"],
  setup: (p, { slots, emit }) => () => {
    filter.chips = p.chips;
    return h("div", { class: "filter-sheet" }, [
      slots.default?.(),
      ...p.chips.map((c: any) => h("button", { type: "button", "data-chip": c.key, onClick: () => emit("remove", c.key) }, c.label)),
    ]);
  },
});
const AppPhoneFold = defineComponent({
  props: ["label"],
  setup: (p, { slots }) => () => (compact.value ? h("details", { "data-fold": p.label }, slots.default?.()) : h("div", slots.default?.())),
});
const table: { phone?: any; rows?: any[] } = {};
const AppDataTable = defineComponent({
  props: ["columns", "rows", "phone", "phonePageSize", "loading", "filtered", "emptyTitle", "emptyDescription", "emptyIcon", "loadingRows"],
  setup: (p, { slots }) => () => {
    table.phone = p.phone;
    table.rows = p.rows;
    const keys: string[] = compact.value
      ? [p.phone.primary, p.phone.trailing, ...(p.phone.meta ?? [])].filter(Boolean)
      : p.columns.map((c: any) => c.key);
    return h("div", { class: "table", "data-cols": p.columns.map((c: any) => c.key).join(",") }, p.rows.map((r: any) =>
      h("div", { class: "row", "data-id": r.id }, keys.map((k) => {
        const col = p.columns.find((c: any) => c.key === k);
        return h("div", { "data-cell": k }, slots[`cell-${k}`]?.({ row: r, value: col?.value ? col.value(r) : r[k] }));
      }))));
  },
});

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(ActivityPage) }) }), {
    attachTo: document.body,
    global: {
      components: {
        AppPageHeader, AppSegmentedControl, AppFilterSheet, AppPhoneFold, AppDataTable,
        AppEmptyState: EmptyStandIn, AppStatBand: pass(), AppStatCard: defineComponent({ props: ["label", "value"], setup: (p) => () => h("div", { class: "stat" }, `${p.label} ${p.value}`) }),
        AppCard: pass(), CardTitle: pass(), CardDescription: pass(), CardContent: pass(), ClientOnly: pass(),
        AppGroupedList: pass(), AppGroupedRow: defineComponent({ props: ["title", "trailing"], setup: (p) => () => h("div", { class: "top" }, p.title) }),
        Icon: pass("i"),
      },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  phone.value = true;
  compact.value = true;
  fetchMock.mockClear();
});

describe("activity on a phone", () => {
  it("a row is who and when, then the event and what it touched", async () => {
    const w = await mountPage();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(table.phone).toEqual({ primary: "who", trailing: "when", meta: ["event", "what"] });
    const r = w.get(".row[data-id=a2]");
    expect(r.findAll("[data-cell]").map((c) => c.attributes("data-cell"))).toEqual(["who", "when", "event", "what"]);
    expect(r.get("[data-cell=who]").text()).toBe("Sam Ortiz");
    expect(r.get("[data-cell=event]").text()).toBe("Download");
    expect(r.get("[data-cell=what]").text()).toBe("Budget 2027.pdf");
    expect(r.get("[data-cell=when]").text()).toMatch(/Dec 9/);
    expect(w.get(".row[data-id=a1] [data-cell=what]").text()).toBe("/demo/documents");
    w.unmount();
  });

  it("the window and the type are one Filter sheet with chips; the figures fold", async () => {
    const w = await mountPage();
    expect(header.actions).toBe(false);
    const sheet = w.get(".filter-sheet");
    expect(sheet.findAll(".seg").map((s) => s.attributes("data-label"))).toEqual(["Time range", "Event type"]);
    expect(w.findAll(".seg").length).toBe(2);
    expect(filter.chips).toEqual([]);
    expect(w.get("[data-fold=Figures]").text()).toContain("Total events 2");

    await sheet.get(".seg[data-label='Time range'] [data-value='7']").trigger("click");
    await sheet.get(".seg[data-label='Event type'] [data-value=download]").trigger("click");
    await flushPromises();
    expect(filter.chips).toEqual([{ key: "range", label: "Last 7 days" }, { key: "type", label: "Downloads" }]);
    expect(fetchMock.mock.calls.at(-1)![1].query).toMatchObject({ eventType: "download" });

    await w.get("[data-chip=type]").trigger("click");
    await flushPromises();
    expect(filter.chips).toEqual([{ key: "range", label: "Last 7 days" }]);
    w.unmount();
  });
});

describe("activity at the desk", () => {
  beforeEach(() => {
    phone.value = false;
    compact.value = false;
  });

  it("keeps the segmented controls and figures, and the recent activity is a table of every column", async () => {
    const w = await mountPage();
    expect(header.actions).toBe(true);
    expect(w.find(".filter-sheet").exists()).toBe(false);
    expect(w.findAll(".seg").map((s) => s.attributes("data-label"))).toEqual(["Time range", "Event type"]);
    expect(w.find("[data-fold]").exists()).toBe(false);
    expect(w.findAll(".stat").length).toBe(4);
    expect(w.get(".table").attributes("data-cols")).toBe("who,event,what,when");
    expect(w.get(".row[data-id=a1]").findAll("[data-cell]").length).toBe(4);
    w.unmount();
  });
});
