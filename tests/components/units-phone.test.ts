/**
 * Units on a phone (docs/plan-ux-rollout.md W8.4): below 768 px the Units page
 * is a lookup (a search and the units grouped by number, each row opening the
 * unit's page) and bulk add is a link to open on a computer; the desk keeps
 * the tiles and the bulk add sheet. The unit's page leads with the residents
 * and their Call · Text · Email, then the balance (money:read only), then the
 * open requests, then vehicles and pets.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref, resolveComponent, Suspense } from "vue";
import { unitBalance, unitGroupKey, unitGroups, unitMatches, latest } from "../../app/components/units/unit-phone";
import AppDeskOnly from "../../app/components/App/DeskOnly.vue";
import { useDeskLink } from "../../core/app/composables/useDeskLink";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }) }));

const phone = ref(true);
const moneyRead = ref(true);
const listed: Record<string, any[]> = {};
const reads: string[] = [];

const UNITS = [
  { id: "u101", unit_number: "101", status: "active", mailbox: "7" },
  { id: "u102", unit_number: "102", status: "active", mailbox: null },
  { id: "u201", unit_number: "201", status: "active", mailbox: null },
  { id: "uA", unit_number: "A1", status: "inactive", mailbox: null },
];
const LINKS = [
  { unit_id: "u101", is_primary_unit: true, member_type: "owner", member_id: { id: "m1", first_name: "Maya", last_name: "Chen" } },
  { unit_id: "u101", member_type: "tenant", member_id: { id: "m2", first_name: "Leo", last_name: "Park" } },
  { unit_id: "u201", member_type: "owner", member_id: { id: "m3", first_name: "Ann", last_name: "Lee" } },
];

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("useMediaQuery", () => phone);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useDeskLink", useDeskLink);
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));
vi.stubGlobal("useCreateIntent", () => {});
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1"), currentOrg: ref({ organization: { id: "org1" } }), isLoading: ref(false) }));
vi.stubGlobal("useRoute", () => ({ query: {}, params: { id: "u101" } }));
vi.stubGlobal("useRouter", () => ({ replace: vi.fn() }));
vi.stubGlobal("navigateTo", vi.fn());
vi.stubGlobal("useDirectusItems", (collection: string) => ({
  list: vi.fn(async () => {
    reads.push(collection);
    return listed[collection] ?? [];
  }),
}));
// Runs the fetcher once, in order, as the client does after mount.
vi.stubGlobal("useAsyncData", async (_key: unknown, fn: () => Promise<unknown>) => ({
  data: ref(await fn()),
  status: ref("success"),
  refresh: vi.fn(),
  error: ref(null),
}));
vi.stubGlobal("useCapabilities", () => ({ can: (c: string) => c === "money:read" && moneyRead.value, load: async () => {} }));
vi.stubGlobal("useDirectusFiles", () => ({ getUrl: () => "", getAuthUrl: () => "" }));
vi.stubGlobal("useModules", () => ({ isEnabled: () => false }));
vi.stubGlobal("useSpaces", () => ({ list: vi.fn(), release: vi.fn() }));
vi.stubGlobal("useUnitRecords", () => ({
  fetchRecords: async () => ({
    access: "admin",
    canManage: true,
    unit: { id: "u101", unit_number: "101", status: "active", mailbox: "7" },
    occupants: [
      { id: "o1", is_primary_unit: true, member_type: "owner", member_id: { id: "m1", first_name: "Maya", last_name: "Chen", email: "maya@x.test" } },
      { id: "o2", member_type: "tenant", member_id: { id: "m2", first_name: "Leo", last_name: "Park", email: null } },
    ],
    pets: [{ id: "p1", name: "Rex", type: "dog", member_id: { id: "m1", first_name: "Maya", last_name: "Chen" } }],
    vehicles: [{ id: "v1", make: "Honda", model: "Fit", license_plate: "ABC123", member_id: { id: "m1", first_name: "Maya", last_name: "Chen" } }],
    leases: [],
  }),
  split: (rows: any[] = []) => ({ current: rows.filter((r) => !r.end_date), history: rows.filter((r) => !!r.end_date) }),
}));

const { default: UnitsPage } = await import("../../app/components/pages/UnitsPage.vue");
const { default: UnitPage } = await import("../../app/pages/[slug]/admin/units/[id].vue");
const { default: AppAzList } = await import("../../app/components/App/AzList.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");
const { default: AppContactActions } = await import("../../app/components/App/ContactActions.vue");
const { default: UnitsUnitRecordList } = await import("../../app/components/units/UnitRecordList.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const none = defineComponent({ setup: () => () => null });
const AppPageHeader = defineComponent({
  props: ["title", "primary", "more", "facts", "description", "backTo"],
  setup: (p, { slots }) => () =>
    h("header", { "data-title": p.title, "data-more": (p.more ?? []).map((m: any) => m.label).join(",") }, [slots.actions?.()]),
});
const AppGroupedList = defineComponent({
  props: ["as", "empty", "emptyTitle"],
  setup: (p, { slots }) => () => h(p.as ?? "div", p.empty ? [h("p", { "data-empty": "" }, p.emptyTitle)] : slots.default?.()),
});
const AppGroupedField = defineComponent({ props: ["label", "value"], setup: (p) => () => h("div", { "data-field": p.label }, `${p.label}: ${p.value}`) });
const AppButton = defineComponent({ inheritAttrs: false, props: ["as"], setup: (p, { slots, attrs }) => () => h(p.as ?? "button", attrs, slots.default?.()) });
const AppInput = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit, attrs }) => () => h("input", { ...attrs, value: p.modelValue, onInput: (e: any) => emit("update:modelValue", e.target.value) }),
});
const UnitsBulkAddSheet = defineComponent({ setup: () => () => h("div", { "data-testid": "bulk-add-sheet" }) });
const AppRecordTile = defineComponent({ props: ["title"], setup: (p) => () => h("div", { "data-testid": "unit-tile" }, p.title) });

async function mountPage(Page: any) {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(Page) }) }), {
    global: {
      components: { AppDeskOnly,
        PageContainer: pass(), AppPageHeader, AppGroupedList, AppGroupedField, AppButton, AppInput, Icon: pass("i"),
        NuxtLink: defineComponent({ props: ["to"], setup: (p, { slots, attrs }) => () => h("a", { ...attrs, href: p.to }, slots.default?.()) }),
        AppAzList, AppGroupedRow, AppContactActions, UnitsUnitRecordList, UnitsBulkAddSheet, AppRecordTile,
        AppSummaryStrip: pass(), AppEmptyState: pass(), AppBottomSheet: none, Label: pass("label"),
        BankPaymentNames: none, SpacesSpaceAssignSheet: none, UnitsPetForm: none, UnitsVehicleForm: none, UnitsLeaseForm: none,
      },
      stubs: { KeepAlive: false },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  phone.value = true;
  moneyRead.value = true;
  reads.length = 0;
  for (const k of Object.keys(listed)) delete listed[k];
  listed.hoa_units = UNITS;
  listed.hoa_member_units = LINKS;
  listed.payment_requests = [
    { member: "m1", unit: "u101", amount_remaining: 120 },
    { member: "m2", unit: null, amount_remaining: "30.50" },
  ];
  listed.hoa_members = [
    { id: "m1", first_name: "Maya", last_name: "Chen", email: "maya@x.test", phone: "(555) 123-4567" },
    { id: "m2", first_name: "Leo", last_name: "Park", email: null, phone: null },
  ];
  listed.hoa_requests = [
    { id: "r1", title: "Leaky faucet", type: "maintenance", status: "open", date_created: "2026-12-01T00:00:00Z" },
  ];
});

describe("the rules", () => {
  it("files a unit under its floor, or its first character", () => {
    expect(unitGroupKey("101")).toBe("1");
    expect(unitGroupKey("1203")).toBe("12");
    expect(unitGroupKey("a4")).toBe("A");
    expect(unitGroupKey("7")).toBe("7");
    expect(unitGroupKey("")).toBe("#");
    const g = unitGroups(["B2", "1203", "101", "A1", "203", "-x"], (n) => n);
    expect(g.map((x) => [x.letter, x.rows])).toEqual([
      ["1", ["101"]], ["2", ["203"]], ["12", ["1203"]], ["A", ["A1"]], ["B", ["B2"]], ["#", ["-x"]],
    ]);
  });

  it("searches number, mailbox and residents", () => {
    const u = { number: "101", mailbox: "7", residents: ["Maya Chen"] };
    expect(unitMatches("chen", u)).toBe(true);
    expect(unitMatches("101", u)).toBe(true);
    expect(unitMatches("mailbox 7", u)).toBe(true);
    expect(unitMatches("park", u)).toBe(false);
  });

  it("counts charges billed to the unit and to its residents with no unit", () => {
    const charges = [
      { member: "m1", unit: "u1", amount_remaining: 100 },
      { member: "m2", unit: null, amount_remaining: "20.25" },
      { member: "m2", unit: "u9", amount_remaining: 50 },
      { member: "m9", unit: null, amount_remaining: 70 },
      { member: "m1", unit: "u1", amount_remaining: 0 },
    ];
    expect(unitBalance(charges, "u1", ["m1", "m2"])).toEqual({ owed: 120.25, count: 2 });
  });

  it("keeps the latest three of a history", () => {
    const rows = ["2024-01-01", "2026-01-01", "2025-01-01", "2023-01-01"].map((end_date, i) => ({ id: String(i), end_date }));
    const l = latest(rows);
    expect(l.rows.map((r) => r.end_date)).toEqual(["2026-01-01", "2025-01-01", "2024-01-01"]);
    expect(l.more).toBe(1);
  });
});

describe("Units below 768 px", () => {
  it("groups the units by number, residents or Vacant as meta, each row to the record", async () => {
    const w = await mountPage(UnitsPage);
    expect(w.findAll("[data-testid=unit-tile]")).toHaveLength(0);
    expect(w.findAll(".az-list__letter").map((x) => x.text())).toEqual(["1", "2", "A"]);
    const rows = w.findAll("[data-testid=units-phone-row]");
    expect(rows.map((r) => r.text())).toEqual([
      expect.stringContaining("Maya Chen, Leo Park"),
      expect.stringContaining("Vacant"),
      expect.stringContaining("Ann Lee"),
      expect.stringContaining("Vacant"),
    ]);
    expect(rows[0]!.attributes("href")).toBe("/demo/admin/units/u101");
    // The owed figure as the desk tile shows it: $120 on the unit, $30.50 on Leo's home unit.
    expect(rows[0]!.text()).toContain("$150.50");
  });

  it("searches residents and numbers", async () => {
    const w = await mountPage(UnitsPage);
    await w.get("[data-testid=az-list-search]").setValue("lee");
    expect(w.findAll("[data-testid=units-phone-row]").map((r) => r.text())).toEqual([expect.stringContaining("201")]);
    await w.get("[data-testid=az-list-search]").setValue("102");
    expect(w.findAll("[data-testid=units-phone-row]").map((r) => r.text())).toEqual([expect.stringContaining("102")]);
  });

  it("offers bulk add only as a link to a computer", async () => {
    const w = await mountPage(UnitsPage);
    expect(w.find("[data-testid=bulk-add-sheet]").exists()).toBe(false);
    expect(w.find("[data-testid=units-add-several]").exists()).toBe(false);
    expect(w.get("header").attributes("data-more")).toContain("Bulk add from a computer");
  });

  it("keeps the desk as it was: tiles and the bulk add sheet", async () => {
    phone.value = false;
    const w = await mountPage(UnitsPage);
    expect(w.findAll("[data-testid=unit-tile]").map((t) => t.text())).toEqual(["101", "102", "201", "A1"]);
    expect(w.find("[data-testid=az-list]").exists()).toBe(false);
    expect(w.find("[data-testid=bulk-add-sheet]").exists()).toBe(true);
    expect(w.find("[data-testid=units-add-several]").exists()).toBe(true);
    expect(w.get("header").attributes("data-more")).toBe("");
  });
});

describe("the unit's page", () => {
  it("leads with the residents and their contact buttons, then balance, requests, vehicles and pets", async () => {
    const w = await mountPage(UnitPage);
    expect(w.get("header").attributes("data-title")).toBe("Unit 101");
    const order = w.findAll("section").map((s) => s.attributes("aria-label"));
    expect(order.slice(0, 5)).toEqual(["Residents", "Balance", "Open requests", "Vehicles", "Pets"]);

    const residents = w.findAll("[data-testid=unit-resident]");
    expect(residents).toHaveLength(2);
    const maya = residents[0]!.findAll("[data-testid=contact-actions] a").map((a) => a.attributes("href"));
    expect(maya).toEqual(["tel:5551234567", "sms:5551234567", "mailto:maya@x.test"]);
    expect(residents[1]!.find("[data-testid=contact-actions]").exists()).toBe(false);

    expect(w.get("[data-testid=unit-balance]").text()).toContain("$150.50");
    expect(w.get("[data-testid=unit-requests]").text()).toContain("Leaky faucet");
    expect(w.get("[data-testid=unit-requests] a").attributes("href")).toBe("/demo/admin/requests/r1");
    expect(w.get("header").attributes("data-more")).toBe("Edit unit,Delete unit");
  });

  it("hides the balance, and reads no charges, without money:read", async () => {
    moneyRead.value = false;
    const w = await mountPage(UnitPage);
    expect(w.find("[data-testid=unit-balance]").exists()).toBe(false);
    expect(reads).not.toContain("payment_requests");
    expect(w.findAll("[data-testid=unit-resident]")).toHaveLength(2);
  });
});
