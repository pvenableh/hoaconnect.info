/**
 * Spaces run on a phone (docs/plan-ux-rollout.md W11.5, 2.9 "Tables", 2.8):
 * the spaces table is on the AppDataTable `phone` contract (space and unit,
 * then the status dot, type and map; no `hideOnMobile`), a row opens the
 * space's sheet (Assign and Release live there), filters and sort sit in one
 * Filter sheet, and New map (which goes on to the map editor) is a desk tool.
 * The desk keeps its inline filters, every column and the row's Assign.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, getCurrentInstance, h, ref, Suspense } from "vue";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import AppDeskOnly from "../../app/components/App/DeskOnly.vue";
import { useDeskLink } from "../../core/app/composables/useDeskLink";
import { EmptyStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const space = (id: string, status: string, unit: string | null) => ({
  id, kind: "full", label: `P-${id}`, status, type: { id: "t1", label: "Parking", icon: "car" },
  map: { id: "m1", title: "Garage" }, unit: unit ? { id: `u${id}`, unit_number: unit } : null, vehicle_count: 1,
});
const spaces = [space("1", "available", null), space("2", "assigned", "4B")];
const phone = ref(true);
const query = ref<Record<string, string>>({});
const confirmMock = vi.fn(async () => false);

vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useDeskLink", useDeskLink);
vi.stubGlobal("useRoute", () => ({ path: "/demo/admin/spaces", get query() { return query.value; } }));
vi.stubGlobal("useRouter", () => ({ replace: vi.fn(async ({ query: q }: any) => (query.value = Object.fromEntries(Object.entries(q).filter(([, v]) => v)) as any)) }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("useHead", () => {});
vi.stubGlobal("useSpaces", () => ({ release: vi.fn(), removeMap: vi.fn() }));
vi.stubGlobal("spaceErrorOf", (_e: unknown, m: string) => ({ message: m }));
vi.stubGlobal("useAsyncData", async (key: string) => {
  if (key === "spaces-run-types") return { data: ref({ types: [{ id: "t1", label: "Parking", archived: false }], offered: [], icons: [], canEdit: true }), refresh: vi.fn() };
  if (key === "spaces-run-maps") return { data: ref({ maps: [{ id: "m1", title: "Garage", kind: "grid", grid_rows: 2, grid_columns: 3, spaces: [] }], canRun: true }), refresh: vi.fn() };
  return { data: ref({ spaces, canRun: true }), status: ref("success"), error: ref(null), refresh: vi.fn() };
});

const { default: SpacesRunPage } = await import("../../app/components/pages/SpacesRunPage.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, props: ["asChild"], setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const AppPageHeader = defineComponent({ props: ["title"], setup: (p, { slots }) => () => h("header", [p.title, slots.actions?.()]) });
const AppTabLine = pass("nav");
const AppFilterSheet = defineComponent({
  props: ["chips", "sortItems", "open", "sort", "title"],
  setup: (p, { slots }) => () => h("div", { "data-testid": "filter-sheet", "data-chips": p.chips.map((c: any) => c.label).join(",") }, slots.default?.()),
});
// The table as the page drives it: the phone contract's cells on a phone,
// every column at the desk. Records the `phone` prop and the columns.
const table: { phone?: any; columns?: any[] } = {};
const AppDataTable = defineComponent({
  props: ["columns", "rows", "phone", "phonePageSize", "loading", "filtered", "sort", "emptyTitle", "emptyDescription", "emptyIcon"],
  setup: (p, { slots }) => {
    const self = getCurrentInstance()!;
    return () => {
      table.phone = p.phone;
      table.columns = p.columns;
      const keys: string[] = phone.value && p.phone
        ? [p.phone.primary, p.phone.trailing, p.phone.status, ...(p.phone.meta ?? [])].filter(Boolean)
        : p.columns.map((c: any) => c.key);
      return h("div", { class: "table" }, p.rows.map((r: any) =>
        h("div", { class: "row", "data-id": r.id, onClick: () => (self.vnode.props as any)?.onRowClick?.(r) },
          keys.map((k) => h("div", { "data-cell": k }, slots[`cell-${k}`]?.({ row: r, value: r[k] }) ?? String(r[k] ?? ""))))));
    };
  },
});
const SpacesSpaceSheet = defineComponent({ props: ["open", "spaceId"], setup: (p) => () => (p.open ? h("section", { "data-testid": "space-sheet", "data-space": p.spaceId }) : null) });

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(SpacesRunPage) }) }), {
    attachTo: document.body,
    global: {
      components: { AppDeskOnly,
        PageContainer: pass(), AppPageHeader, AppTabLine, AppButton, AppInput: pass("input"), AppDataTable, AppFilterSheet,
        AppEmptyState: EmptyStandIn, Icon: pass("i"), Label: pass("label"), Select: pass(), AppSelectTrigger: pass(), SelectValue: pass(),
        AppSelectContent: pass(), SelectItem: pass(), SpacesSpaceStatusChip: defineComponent({ props: ["status"], setup: (p) => () => h("span", { class: "dot" }, p.status) }),
        SpacesSpaceSheet, SpacesSpaceAddSheet: pass(), SpacesSpaceAssignSheet: pass(), SpacesSpaceMapSettingsSheet: pass(),
        SpacesSpaceTypesEditor: pass(), NuxtLink: pass("a"),
      },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  phone.value = true;
  query.value = {};
});

describe("spaces run on a phone", () => {
  it("gives the table a phone row and drops hideOnMobile", async () => {
    const w = await mountPage();
    expect(table.phone).toEqual({ primary: "label", trailing: "unit", status: "status", meta: ["type", "map"] });
    expect(table.columns!.some((c) => "hideOnMobile" in c)).toBe(false);
    expect(readFileSync(resolve(__dirname, "../../app/components/pages/SpacesRunPage.vue"), "utf8")).not.toMatch(/hideOnMobile|stack:/);
    const row = w.get(".row[data-id='2']");
    expect(row.findAll("[data-cell]").map((c) => c.attributes("data-cell"))).toEqual(["label", "unit", "status", "type", "map"]);
    expect(row.text()).toContain("4B");
    expect(row.find("[data-release]").exists()).toBe(false);
    w.unmount();
  });

  it("puts the filters in one sheet and opens a space's sheet from its row", async () => {
    const w = await mountPage();
    expect(w.find("[data-testid=spaces-phone-filters] [data-testid=filter-sheet]").exists()).toBe(true);
    expect(w.find(".spaces-filters").exists()).toBe(false);
    await w.get(".row[data-id='1']").trigger("click");
    expect(w.get("[data-testid=space-sheet]").attributes("data-space")).toBe("1");
    w.unmount();
  });

  it("offers no New map on a phone; the maps still open", async () => {
    query.value = { view: "maps" };
    const w = await mountPage();
    expect(w.find("[data-testid=space-map-new]").exists()).toBe(false);
    expect(w.find("[data-testid=space-maps-desk-note]").exists()).toBe(true);
    expect(w.get("[data-map=m1]").text()).toContain("Open");
    w.unmount();
  });
});

describe("spaces run at the desk", () => {
  it("keeps the inline filters, every column and the row's Assign / Release", async () => {
    phone.value = false;
    const w = await mountPage();
    expect(w.find(".spaces-filters").exists()).toBe(true);
    expect(w.find("[data-testid=spaces-phone-filters]").exists()).toBe(false);
    expect(w.get(".row[data-id='1']").findAll("[data-cell]").map((c) => c.attributes("data-cell"))).toEqual([
      "label", "type", "map", "status", "unit", "vehicles", "actions",
    ]);
    expect(w.find("[data-assign='1']").exists()).toBe(true);
    expect(w.find("[data-release='2']").exists()).toBe(true);
    w.unmount();
  });

  it("keeps New map on the maps view", async () => {
    phone.value = false;
    query.value = { view: "maps" };
    const w = await mountPage();
    expect(w.find("[data-testid=space-map-new]").exists()).toBe(true);
    expect(w.find("[data-testid=space-maps-desk-note]").exists()).toBe(false);
    w.unmount();
  });
});
