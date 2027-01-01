/**
 * Settings › Vendors & management on a phone (docs/plan-ux-rollout.md W11.5,
 * 2.9 "Settings"): each section is a grouped list. A vendor row opens its
 * edit sheet, which also carries Archive and Delete (Delete keeps its
 * confirm). A manager's grant switches stay inline; "Set all at once" is a
 * sheet. Routing's board switch is inline and saves as it flips; the map
 * edits in a sheet. The desk keeps its cards, row buttons and selects.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, reactive, ref, resolveComponent, Suspense } from "vue";
import { TabLineStandIn, EmptyStandIn, StatusDotStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const vendorRows = [
  { id: "v1", company: "Acme Mgmt", name: "Jo", category: "management", management_role: "general", email: "jo@acme.test", status: "active", show_to_members: true },
  { id: "v2", company: null, name: "Ann Lee", category: "attorney", email: "ann@law.test", status: "inactive", show_to_members: true },
];
const managerRows = [{ id: "m1", first_name: "Pat", last_name: "Manager", email: "pat@pm.test", status: "active", manager_permissions: { inquiries: true } }];
const vendorsApi = { list: vi.fn(async () => vendorRows.map((v) => ({ ...v }))), update: vi.fn(async () => ({})), remove: vi.fn(async () => {}), create: vi.fn() };
const membersApi = { list: vi.fn(async () => managerRows.map((m) => ({ ...m }))) };
const orgApi = { get: vi.fn(async () => ({ inquiry_routing: { board_default: true, map: {} } })), update: vi.fn(async () => ({})) };
const fetchMock = vi.fn(async (_url: string, opts: any) => ({ manager_permissions: { ...opts.body, inquiries: true }, recorded: true, recordError: null, summary: null }));
const confirmMock = vi.fn(async () => false);
const phone = ref(true);
const tab = ref("vendors");

vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRolePropertyManager: "pm-role" } }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1"), currentOrg: ref({ organization: { name: "Demo" } }) }));
vi.stubGlobal("useDirectusItems", (c: string) => (c === "hoa_vendors" ? vendorsApi : c === "hoa_members" ? membersApi : orgApi));
vi.stubGlobal("useTabQuery", () => tab);
const route = reactive({ query: {} as Record<string, string> });
const navigateTo = vi.fn();
vi.stubGlobal("useRoute", () => route);
vi.stubGlobal("navigateTo", navigateTo);
vi.stubGlobal("useAiContext", () => ({ setContext: vi.fn(), clearContext: vi.fn() }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useModules", () => ({ isEnabled: () => true }));
vi.stubGlobal("$fetch", fetchMock);

const { default: Page } = await import("../../app/components/pages/SettingsPropertyManagementPage.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");
const { default: PropertyManagementPresetSheet } = await import("../../app/components/PropertyManagement/PresetSheet.vue");
const { default: PropertyManagementRoutingSheet } = await import("../../app/components/PropertyManagement/RoutingSheet.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const AppGroupedList = defineComponent({ props: ["as", "empty", "emptyTitle"], setup: (p, { slots }) => () => h(p.as ?? "div", { class: "grouped" }, p.empty ? p.emptyTitle : slots.default?.()) });
const AppSwitch = defineComponent({
  inheritAttrs: false,
  props: ["modelValue", "disabled"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("button", { ...attrs, role: "switch", "aria-checked": String(!!p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("section", { class: "sheet", "data-title": p.title }, [slots.default?.(), h("footer", slots.footer?.())]) : null),
});
const field = defineComponent({ inheritAttrs: false, props: ["modelValue"], setup: (p, { attrs }) => () => h("input", { ...attrs, value: p.modelValue }) });

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(Page) }) }), {
    attachTo: document.body,
    global: {
      components: {
        PageContainer: pass(), AppPageHeader: defineComponent({ props: ["title"], setup: (p) => () => h("header", p.title) }),
        AppTabLine: TabLineStandIn, AppTabPanels: pass(), AppCard: pass(), CardTitle: pass(), CardDescription: pass(), CardContent: pass(),
        AppButton, AppGroupedList, AppGroupedRow, AppSwitch, AppBottomSheet, AppStatusDot: StatusDotStandIn, Icon: pass("i"), AppEmptyState: EmptyStandIn,
        Label: pass("label"), AppInput: field, DateInput: field, ManagementTransitionWizard: pass(), NuxtLink: pass("a"),
        PropertyManagementPresetSheet, PropertyManagementRoutingSheet,
        AppSegmentedControl: defineComponent({ props: ["items", "modelValue"], emits: ["update:modelValue"], setup: (p, { emit }) => () => h("div", { "data-testid": "vendor-show" }, p.items.map((i: any) => h("button", { "data-show": i.value, onClick: () => emit("update:modelValue", i.value) }, `${i.label} ${i.count}`))) }),
      },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  phone.value = true;
  tab.value = "vendors";
  [vendorsApi.update, vendorsApi.remove, orgApi.update, fetchMock, confirmMock].forEach((f) => f.mockClear());
  confirmMock.mockResolvedValue(false);
});

describe("vendors & management on a phone", () => {
  it("lists vendors as grouped rows; a row opens its sheet with Archive and Delete", async () => {
    const w = await mountPage();
    expect(w.get("header").text()).toBe("Vendors & management");
    const rows = w.findAll("[data-testid=vendors-phone] [data-vendor]");
    expect(rows.map((r) => r.text())).toEqual([expect.stringContaining("Acme Mgmt"), expect.stringContaining("Ann Lee")]);
    expect(rows[0]!.text()).toContain("Management · General · Jo");
    expect(rows[1]!.get(".status-dot").attributes("aria-label")).toBe("Inactive");
    expect(w.find("[title=Delete]").exists()).toBe(false);

    await rows[1]!.trigger("click");
    const verbs = w.get("[data-testid=vendor-sheet-verbs]");
    expect(verbs.findAll("button").every((b) => b.attributes("type") === "button")).toBe(true);
    await w.get("[data-testid=vendor-delete]").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({ title: "Permanently delete Ann Lee?", destructive: true }));
    expect(vendorsApi.remove).not.toHaveBeenCalled();
    await w.get("[data-testid=vendor-archive]").trigger("click");
    await flushPromises();
    expect(vendorsApi.update).toHaveBeenCalledWith("v2", { status: "archived" });
    w.unmount();
  });

  it("keeps a manager's switches inline and sets a preset through a sheet", async () => {
    tab.value = "managers";
    const w = await mountPage();
    const m = w.get("[data-manager=m1]");
    expect(m.text()).toContain("Pat Manager");
    const sw = m.get("[data-grant=violations] [role=switch]");
    expect(sw.attributes("aria-checked")).toBe("false");
    await sw.trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/org/managers/grants", expect.objectContaining({ body: expect.objectContaining({ memberId: "m1", key: "violations", value: true }) }));

    await m.get("[data-testid=manager-preset-open]").trigger("click");
    const sheet = w.get("[data-testid=manager-preset-sheet]");
    await sheet.get("[data-preset=full_service]").trigger("click");
    await sheet.trigger("submit");
    await flushPromises();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/org/managers/grants", expect.objectContaining({ body: expect.objectContaining({ presetKey: "full_service" }) }));
    w.unmount();
  });

  it("saves the board switch as it flips and edits the map in a sheet", async () => {
    tab.value = "routing";
    const w = await mountPage();
    await w.get("[data-testid=routing-board-default]").trigger("click");
    await flushPromises();
    expect(orgApi.update).toHaveBeenCalledWith("org1", { inquiry_routing: expect.objectContaining({ board_default: false }) });

    const first = w.findAll("[data-routing-row]")[0]!;
    const type = first.attributes("data-routing-row")!;
    expect(first.text()).toContain("General");
    await first.trigger("click");
    await w.get(`select[data-routing=${type}]`).setValue("violations");
    await w.get("[data-testid=routing-sheet]").trigger("submit");
    await flushPromises();
    expect(orgApi.update).toHaveBeenLastCalledWith("org1", { inquiry_routing: expect.objectContaining({ map: expect.objectContaining({ [type]: "violations" }) }) });
    expect(w.find("[data-testid=routing-sheet]").exists()).toBe(false);
    expect(w.get(`[data-routing-row=${type}]`).text()).toContain("Violations / Management");
    w.unmount();
  });
});

describe("vendors & management at the desk", () => {
  it("keeps the vendor card with each row's edit, archive and delete", async () => {
    phone.value = false;
    const w = await mountPage();
    expect(w.find("[data-testid=vendors-phone]").exists()).toBe(false);
    expect(w.findAll("[title=Delete]")).toHaveLength(2);
    expect(w.findAll("[title=Archive]")).toHaveLength(2);
    w.unmount();
  });

  it("keeps the preset buttons and the routing selects with Save routing", async () => {
    phone.value = false;
    tab.value = "managers";
    let w = await mountPage();
    expect(w.find("[data-testid=managers-phone]").exists()).toBe(false);
    expect(w.text()).toContain("Set all at once:");
    w.unmount();
    tab.value = "routing";
    w = await mountPage();
    expect(w.find("[data-testid=routing-phone]").exists()).toBe(false);
    expect(w.findAll("select").length).toBeGreaterThan(0);
    expect(w.text()).toContain("Save routing");
    w.unmount();
  });
});

/**
 * Around a save (docs/spec-saving-state.md): a refused Archive closed the
 * vendor's sheet, a refused preset closed its sheet, and every reread replaced
 * the vendors with "Loading…". Each fails on the code before useSaving.
 */
describe("vendors & management around a save", () => {
  it("a refused Archive leaves the vendor's sheet open", async () => {
    const w = await mountPage();
    await w.findAll("[data-testid=vendors-phone] [data-vendor]")[1]!.trigger("click");
    vendorsApi.update.mockRejectedValueOnce(new Error("No"));
    await w.get("[data-testid=vendor-archive]").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=vendor-archive]").exists()).toBe(true);
    await w.get("[data-testid=vendor-archive]").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=vendor-archive]").exists()).toBe(false);
    w.unmount();
  });

  it("a refused preset leaves its sheet open with the choice", async () => {
    tab.value = "managers";
    const w = await mountPage();
    await w.get("[data-testid=manager-preset-open]").trigger("click");
    const sheet = w.get("[data-testid=manager-preset-sheet]");
    await sheet.get("[data-preset=full_service]").trigger("click");
    fetchMock.mockRejectedValueOnce(new Error("No"));
    await sheet.trigger("submit");
    await flushPromises();
    expect(w.get("[data-testid=manager-preset-sheet] [data-preset=full_service]").attributes("aria-pressed")).toBe("true");
    w.unmount();
  });

  it("the vendors stay on screen while they are read again", async () => {
    phone.value = false;
    const w = await mountPage();
    let done!: (v: typeof vendorRows) => void;
    vendorsApi.list.mockImplementationOnce(() => new Promise((r) => (done = r as never)) as never);
    await w.findAll("[title=Archive]")[0]!.trigger("click");
    await flushPromises();
    expect(w.text()).toContain("Acme Mgmt");
    expect(w.text()).not.toContain("Loading…");
    done(vendorRows);
    await flushPromises();
    w.unmount();
  });
});

describe("vendors never hired", () => {
  const bid = { id: "v3", company: "Bid Co", category: "other", services: "Cameras", status: "reference", show_to_members: false };
  const standings = { ready: true, vendors: { v1: { standing: "hired", people: [], records: 0 }, v2: { standing: "hired", people: [], records: 0 }, v3: { standing: "quoted", people: ["Jo Lee"], records: 2 } } };
  beforeEach(() => {
    phone.value = false;
    vendorsApi.list.mockImplementation(async () => [...vendorRows, bid].map((v) => ({ ...v })) as any);
    fetchMock.mockImplementation(async () => standings as any);
  });

  it("have a list of their own, and a search says when the match is in the other one", async () => {
    const w = await mountPage();
    const names = () => w.findAll("[data-testid=vendor-page-link]").map((l) => l.text());
    expect(names()).toEqual(["Acme Mgmt", "Ann Lee"]);
    await w.get("[data-show=never]").trigger("click");
    expect(names()).toEqual(["Bid Co"]);
    expect(w.text()).toContain("Gave a price");
    w.unmount();
  });

  it("with documents on file are archived, not deleted", async () => {
    const w = await mountPage();
    await w.get("[data-show=never]").trigger("click");
    await w.get("[title=Delete]").trigger("click");
    await flushPromises();
    expect(confirmMock).not.toHaveBeenCalled();
    expect(vendorsApi.remove).not.toHaveBeenCalled();
    w.unmount();
  });

  it("open their form from their own page, and go back there", async () => {
    route.query = { edit: "v3" };
    const w = await mountPage();
    expect(w.get(".sheet").attributes("data-title")).toBe("Edit vendor");
    await w.findAll(".sheet footer button")[0]!.trigger("click");
    await flushPromises();
    expect(navigateTo).toHaveBeenCalledWith("/demo/admin/vendors/v3", { replace: true });
    route.query = {};
    w.unmount();
  });
});
