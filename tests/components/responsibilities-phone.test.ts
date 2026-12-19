/**
 * Responsibilities on a phone (docs/plan-ux-rollout.md W11.3, 2.8, 2.9): the
 * list only. The map and the drag strip are desk tools, so a phone hides the
 * Grid | Map line (even for a `?view=map` link) and shows one line "Use the map
 * on a computer" with Copy link. A row is the W5.3 phone contract (the job,
 * then its status dot, who and last verified), and its ⋯ assigns or hands over
 * through the same holder sheet a drop opens. The job's page pins its one verb
 * (Assign, or Hand Over) and puts the rest in ⋯; its facts are grouped rows and
 * its history the latest three with Show all. The desk is unchanged.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, reactive, ref, resolveComponent, Suspense } from "vue";
import AppDeskOnly from "../../app/components/App/DeskOnly.vue";
import { useDeskLink } from "../../core/app/composables/useDeskLink";
import { TabLineStandIn, EmptyStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const holder = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, kind: "member", ref: `m-${id}`, name, role: "owner", start_date: "2026-01-01", end_date: null, notes: null, ...extra,
});
const job = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Job ${id}`, category: "governance", status: "active", cadence: "annual", basis: "statute",
  basis_reference: null, last_verified: "2026-11-03", last_verified_by: null, member_visible: true, project: null,
  description: null, notes: null, evidence: [], holders: [], assignees: [], unassignedSince: "2026-01-01",
  nextReview: "2027-11-03", reviewOverdue: false, date_created: "2026-01-01T00:00:00Z", sort: 0, ...extra,
});
const pat = holder("a1", "Pat Treasurer");
const sam = holder("a2", "Sam Backup", { role: "backup" });
const rows = [
  job("j1"),
  job("j2", { holders: [pat], assignees: [pat], unassignedSince: null }),
  job("j3", { holders: [pat, sam], assignees: [pat, sam, holder("a3", "Old One", { end_date: "2025-12-31" }), holder("a4", "Older", { end_date: "2024-12-31" })], unassignedSince: null }),
  job("j4", { status: "retired" }),
];

const phone = ref(true);
const compact = ref(true);
const view = ref("grid");
const canEdit = ref(true);
const register = reactive({
  rows,
  total: rows.length,
  count: rows.length,
  pending: false,
  error: null as string | null,
  statusItems: [] as { value: string; label: string; count: number }[],
  filters: { category: "all", holder: "any", basis: "any", review: "any", unassigned: "show" } as Record<string, string>,
  find: (id: string) => rows.find((r) => r.id === id),
  open: vi.fn(),
  refresh: vi.fn(),
});
const reg = {
  resource: register,
  viewer: ref({ canEdit: true, isAdmin: true }),
  visibility: ref({}),
  asOf: ref("2026-12-12"),
  asOfIsToday: ref(true),
  meta: ref({ asOf: "2026-12-12" }),
  setAsOf: vi.fn(),
  applyTemplate: vi.fn(),
  setVisibility: vi.fn(),
  createJob: vi.fn(),
  patchJob: vi.fn(),
  handOver: vi.fn(),
  addHolder: vi.fn(),
  retireJob: vi.fn(),
  markVerified: vi.fn(),
  correctHolder: vi.fn(),
};

vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useDeskLink", useDeskLink);
vi.stubGlobal("useWidthClass", () => ({ isCompact: compact }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useResponsibilitiesResource", () => {
  reg.viewer.value = { canEdit: canEdit.value, isAdmin: canEdit.value };
  return reg;
});
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => false) }));
vi.stubGlobal("useTabQuery", () => view);
vi.stubGlobal("useRegisterFocus", () => ({
  holder: ref(null), unassigned: ref(true), focus: ref({ holder: null, unassigned: true }), showAll: vi.fn(),
}));
vi.stubGlobal("useDirectusFiles", () => ({ getUrl: (id: string) => `/f/${id}` }));
const resp = await import("#core/app/composables/useResponsibilitiesResource");
vi.stubGlobal("registerToday", () => "2026-12-12");
vi.stubGlobal("registerDay", resp.registerDay);
vi.stubGlobal("RESPONSIBILITY_STATUS_CLASS", resp.RESPONSIBILITY_STATUS_CLASS);

const { default: IndexPage } = await import("../../app/components/Board/HandlesWorking.vue");
const { default: ResponsibilityPanel } = await import("../../app/components/panels/ResponsibilityPanel.vue");
const { default: ResponsibilitiesRowMore, holderVerbs } = await import("../../app/components/Responsibilities/RowMore.vue");
const { default: AppStatusDot } = await import("../../app/components/App/StatusDot.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");
const { toast } = await import("vue-sonner");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const DropdownMenuItem = defineComponent({
  inheritAttrs: false,
  emits: ["select", "click"],
  setup: (_, { slots, attrs, emit }) => () => h("button", { ...attrs, role: "menuitem", onClick: () => (emit("select"), emit("click")) }, slots.default?.()),
});
const header: { primary?: any; more?: any[]; actions?: boolean } = {};
const AppPageHeader = defineComponent({
  props: ["title", "description", "primary", "more"],
  setup: (p, { slots }) => () => {
    header.primary = p.primary;
    header.more = p.more;
    header.actions = !!slots.actions;
    return h("header", [h("h1", p.title), h("div", { "data-testid": "header-actions" }, slots.actions?.())]);
  },
});
const table: { phone?: any; stack?: any } = {};
// The index as the page drives it: the phone contract's cells below 640 px,
// every column's cell at the desk.
const AppResourceIndex = defineComponent({
  props: ["resource", "columns", "phone", "stack"],
  setup: (p, { slots }) => () => {
    table.phone = p.phone;
    table.stack = p.stack;
    const keys: string[] = compact.value
      ? [p.phone.primary, p.phone.status, ...(p.phone.meta ?? [])]
      : p.columns.map((c: any) => c.key);
    return h("div", { class: "index" }, p.resource.rows.map((r: any) =>
      h("div", { class: "row", "data-id": r.id }, keys.map((k) =>
        h("div", { "data-cell": k }, slots[`cell-${k}`]?.({ row: r, value: p.columns.find((c: any) => c.key === k)?.value?.(r) ?? r[k] }))))));
  },
});
const holderForm: { open?: boolean; mode?: string; holder?: any; job?: any; initialPick?: any } = {};
const ResponsibilitiesHolderForm = defineComponent({
  props: ["open", "orgId", "job", "mode", "holder", "initialPick", "handOver", "addHolder"],
  setup: (p) => () => {
    Object.assign(holderForm, { open: p.open, mode: p.mode, holder: p.holder, job: p.job, initialPick: p.initialPick });
    return p.open ? h("section", { class: "holder-sheet" }) : null;
  },
});
const AppBottomSheet = defineComponent({
  props: ["open", "title", "size"],
  setup: (p, { slots }) => () => (p.open ? h("section", { class: "sheet", "data-title": p.title }, slots.default?.()) : null),
});
const AppGroupedList = defineComponent({ inheritAttrs: false, props: ["as"], setup: (p, { slots, attrs }) => () => h(p.as ?? "div", attrs, slots.default?.()) });
const AppGroupedField = defineComponent({ props: ["label", "value"], setup: (p) => () => h("div", { class: "field" }, `${p.label}: ${p.value}`) });
const shell: { verb?: any; more?: any; actions?: boolean } = {};
const AppSlideOverShell = defineComponent({
  props: ["title", "subtitle", "page", "verb", "more"],
  setup: (p, { slots }) => () => {
    shell.verb = p.verb;
    shell.more = p.more;
    shell.actions = !!slots.actions;
    return h("div", { class: "shell" }, [h("div", { "data-testid": "shell-actions" }, slots.actions?.()), slots.default?.()]);
  },
});

const components = { AppDeskOnly,
  PageContainer: pass(), AppPageHeader, AppResourceIndex, AppButton, AppStatusDot, AppBottomSheet, AppGroupedList, AppGroupedField, AppGroupedRow,
  AppTabLine: TabLineStandIn, AppEmptyState: EmptyStandIn, AppStatBand: pass(), AppCountUp: pass("span"), AppDropTarget: pass("span"),
  ResponsibilitiesFocusBar: pass(), ResponsibilitiesVisibilityMenu: pass(), ResponsibilitiesMapSlider: pass(),
  ResponsibilitiesMap: pass("figure"), ResponsibilitiesJobForm: pass(), ResponsibilitiesHolderChips: pass("span"),
  ResponsibilitiesHolderForm, ResponsibilitiesHolderCorrectForm: pass(), ResponsibilitiesRowMore, AppSlideOverShell,
  Select: pass(), AppSelectTrigger: pass(), SelectValue: pass(), AppSelectContent: pass(), SelectItem: pass(),
  DropdownMenu: pass(), DropdownMenuTrigger: pass(), AppDropdownMenuContent: pass(), DropdownMenuItem,
  Label: pass("label"), DateInput: pass("input"), Icon: pass("i"), NuxtLink: pass("a"),
};

async function mountWith(comp: any, props: Record<string, unknown> = {}) {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(comp, props) }) }), {
    attachTo: document.body,
    // Auto-imports a template reads resolve on the instance, not globalThis.
    global: { components, config: { globalProperties: { registerDay: resp.registerDay, RESPONSIBILITY_STATUS_CLASS: resp.RESPONSIBILITY_STATUS_CLASS } } },
  });
  await flushPromises();
  return w;
}
const rowEl = (w: any, id: string) => w.get(`.row[data-id=${id}]`);
const verbs = (el: any) => el.findAll("[data-verb]").map((b: any) => b.text());

beforeEach(() => {
  phone.value = true;
  compact.value = true;
  view.value = "grid";
  canEdit.value = true;
  Object.keys(holderForm).forEach((k) => delete (holderForm as any)[k]);
});

describe("responsibilities on a phone: the list", () => {
  it("is on the phone contract: the job, then the status dot, who and last verified", async () => {
    const w = await mountWith(IndexPage);
    expect(table.phone).toEqual({ primary: "title", status: "status", meta: ["who", "last_verified"] });
    const r = rowEl(w, "j2");
    expect(r.get("[data-cell=title]").text()).toContain("Job j2");
    expect(r.get("[data-cell=status] .app-status-dot").attributes("data-tone")).toBe("good");
    expect(r.get("[data-cell=status]").text()).toBe("Active");
    expect(r.get("[data-cell=who]").text()).toContain("Pat Treasurer");
    expect(rowEl(w, "j1").get("[data-cell=who]").text()).toBe("Unassigned");
    expect(r.get("[data-cell=last_verified]").text()).toBe("Verified Nov 3, 2026");
    w.unmount();
  });

  it("hides the map, even for a ?view=map link, and offers it on a computer with Copy link", async () => {
    view.value = "map";
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const w = await mountWith(IndexPage);
    expect(w.find("nav").exists()).toBe(false);
    expect(w.find("figure").exists()).toBe(false);
    expect(w.find(".index").exists()).toBe(true);
    const line = w.get("[data-testid=responsibilities-map-desk-only]");
    expect(line.text()).toContain("Use the map on a computer");
    await line.get("button").trigger("click");
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("view=map"));
    expect(toast.success).toHaveBeenCalled();
    w.unmount();
  });

  it("the header: New job is the primary, the Florida list and Export PDF are in ⋯", async () => {
    const w = await mountWith(IndexPage);
    expect(header.actions).toBe(false);
    expect(header.primary.label).toBe("New job");
    expect(header.more!.map((m) => m.label)).toEqual(["Add the Florida condominium list", "Export PDF"]);
    w.unmount();
  });

  it("a row's ⋯ assigns or hands over through the holder sheet", async () => {
    const w = await mountWith(IndexPage);
    expect(verbs(rowEl(w, "j1"))).toEqual(["Assign"]);
    expect(verbs(rowEl(w, "j2"))).toEqual(["Hand over", "Add a holder"]);
    expect(verbs(rowEl(w, "j3"))).toEqual(["Hand over from Pat Treasurer", "Hand over from Sam Backup", "Add a holder"]);
    expect(rowEl(w, "j4").find("[data-testid=responsibility-row-more]").exists()).toBe(false);

    expect(w.find(".holder-sheet").exists()).toBe(false);
    await rowEl(w, "j2").get("[data-verb='hand-over:a1']").trigger("click");
    expect(holderForm).toMatchObject({ open: true, mode: "hand-over", holder: { id: "a1" }, job: { id: "j2" }, initialPick: null });

    await rowEl(w, "j1").get("[data-verb=assign]").trigger("click");
    expect(holderForm).toMatchObject({ open: true, mode: "assign", holder: null, job: { id: "j1" } });
    expect(reg.handOver).not.toHaveBeenCalled();
    expect(reg.addHolder).not.toHaveBeenCalled();
    w.unmount();
  });

  it("a reader (no edit) gets no ⋯ and no New job", async () => {
    canEdit.value = false;
    const w = await mountWith(IndexPage);
    expect(w.find("[data-testid=responsibility-row-more]").exists()).toBe(false);
    expect(header.primary).toBeUndefined();
    expect(header.more!.map((m) => m.label)).toEqual(["Export PDF"]);
    w.unmount();
  });

  it("holderVerbs: none for a retired job", () => {
    expect(holderVerbs({ status: "retired", assignees: [pat] } as any)).toEqual([]);
  });
});

describe("responsibilities at the desk: unchanged", () => {
  beforeEach(() => {
    phone.value = false;
    compact.value = false;
  });

  it("keeps the Grid | Map line, the header actions, the stacked rows and the drop targets", async () => {
    const w = await mountWith(IndexPage);
    expect(w.find("nav").exists()).toBe(true);
    expect(header.actions).toBe(true);
    expect(header.primary).toBeUndefined();
    expect(header.more).toBeUndefined();
    expect(w.get("[data-testid=header-actions]").text()).toContain("New job");
    expect(table.stack).toMatchObject({ primary: "title", end: "status" });
    const r = rowEl(w, "j2");
    expect(r.findAll("[data-cell]").map((c: any) => c.attributes("data-cell"))).toEqual(["title", "who", "cadence", "basis", "last_verified", "status"]);
    expect(r.find("[data-testid=responsibility-row-more]").exists()).toBe(false);
    expect(r.find(".app-status-dot").exists()).toBe(false);
    expect(r.get("[data-cell=status]").text()).toBe("active");
    expect(r.get("[data-cell=last_verified]").text()).toBe("Nov 3, 2026");
    expect(w.find("[data-testid=responsibilities-map-desk-only]").exists()).toBe(false);
    w.unmount();
  });

  it("draws the map for ?view=map", async () => {
    view.value = "map";
    const w = await mountWith(IndexPage);
    expect(w.find("figure").exists()).toBe(true);
    expect(w.find(".index").exists()).toBe(false);
    w.unmount();
  });
});

describe("a job's page on a phone", () => {
  it("pins Assign for a job nobody holds; the rest is in ⋯", async () => {
    const w = await mountWith(ResponsibilityPanel, { id: "j1", page: "/admin/responsibilities" });
    expect(shell.actions).toBe(false);
    expect(shell.verb.label).toBe("Assign");
    expect(shell.more.map((m: any) => m.label)).toEqual(["Mark Verified Today", "Edit Job", "Retire Job"]);
    shell.verb.onSelect();
    await flushPromises();
    expect(holderForm).toMatchObject({ open: true, mode: "assign", holder: null });
    w.unmount();
  });

  it("with two open holders, Hand Over asks which in a sheet", async () => {
    const w = await mountWith(ResponsibilityPanel, { id: "j3", page: "/admin/responsibilities" });
    expect(shell.verb.label).toBe("Hand Over");
    expect(shell.more.map((m: any) => m.label)).toEqual(["Add a Holder", "Mark Verified Today", "Edit Job", "Retire Job"]);
    shell.verb.onSelect();
    await flushPromises();
    const sheet = w.get(".sheet");
    expect(sheet.attributes("data-title")).toBe("Hand over from");
    await w.get("[data-testid=hand-over-from-a2]").trigger("click");
    await flushPromises();
    expect(w.find(".sheet").exists()).toBe(false);
    expect(holderForm).toMatchObject({ open: true, mode: "hand-over", holder: { id: "a2" } });
    w.unmount();
  });

  it("facts are grouped rows; the history shows the latest three, then Show all", async () => {
    const w = await mountWith(ResponsibilityPanel, { id: "j3", page: "/admin/responsibilities" });
    expect(w.find("[data-testid=responsibility-facts-phone]").exists()).toBe(true);
    expect(w.text()).not.toContain("Older");
    const all = w.get("[data-testid=responsibility-history-all]");
    expect(all.text()).toBe("Show all 4");
    await all.trigger("click");
    expect(w.text()).toContain("Older");
    expect(w.text()).toContain("Job added");
    w.unmount();
  });

  it("at the desk (or as a slide-over) keeps its header actions and every row", async () => {
    phone.value = false;
    const w = await mountWith(ResponsibilityPanel, { id: "j3", page: "/admin/responsibilities" });
    expect(shell.verb).toBeNull();
    expect(shell.more).toBeUndefined();
    expect(shell.actions).toBe(true);
    expect(w.find("[data-testid=responsibility-facts-phone]").exists()).toBe(false);
    expect(w.text()).toContain("Older");
    w.unmount();

    phone.value = true;
    const s = await mountWith(ResponsibilityPanel, { id: "j3" });
    expect(shell.verb).toBeNull();
    expect(shell.actions).toBe(true);
    s.unmount();
  });
});
