/**
 * Website leads on a phone (docs/plan-ux-rollout.md W11.5, 2.9 "Queues"):
 * a row per lead (name, what about, age, status dot) that opens as a sheet
 * with Call · Text · Email and Mark handled. No swipe. The desk keeps its
 * cards with the inline mail and phone links and Mark handled / Reopen.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, resolveComponent, Suspense } from "vue";
import { EmptyStandIn, StatusDotStandIn, StatusPickerStandIn, GroupedFieldStandIn, PageHeaderStandIn, TabLineStandIn } from "../helpers/stand-ins";

const now = Date.now();
const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();
const leads = ref<any[]>([]);
const seed = () => [
  { id: "l1", status: "new", date_created: daysAgo(3), description: "Is unit 4 for sale?", metadata: { visitor_name: "Dana Buyer", visitor_email: "dana@example.test", visitor_phone: "(555) 222-3333", inquiry_category: "sale" } },
  { id: "l2", status: "resolved", date_created: daysAgo(10), description: null, metadata: { visitor_name: "Rory Renter", visitor_email: "rory@example.test", inquiry_category: "rental" } },
];
const updateRequest = vi.fn(async (id: string, patch: { status: string }) => {
  leads.value = leads.value.map((l) => (l.id === id ? { ...l, status: patch.status } : l));
});
const phone = ref(true);

vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useRequests", () => ({ list: vi.fn(), updateRequest }));
vi.stubGlobal("useAsyncData", async () => ({ data: leads, status: ref("success"), refresh: vi.fn(async () => {}) }));

const { default: LeadsPage } = await import("../../app/pages/[slug]/admin/leads.vue");
const { default: LeadsLeadSheet } = await import("../../app/components/Leads/LeadSheet.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");
const { default: AppContactActions } = await import("../../app/components/App/ContactActions.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppGroupedList = defineComponent({ props: ["as"], setup: (p, { slots }) => () => h(p.as ?? "div", slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, props: ["as"], setup: (p, { slots, attrs }) => () => h(p.as ?? "button", attrs, slots.default?.()) });
const AppPageHeader = PageHeaderStandIn;
const AppTabLine = TabLineStandIn;
const AppBottomSheet = defineComponent({
  props: ["open", "title", "description"],
  setup: (p, { slots }) => () => (p.open ? h("section", { class: "sheet", "data-title": p.title }, [slots.header?.({ titleId: "t", descId: "d" }), slots.default?.(), h("footer", slots.footer?.())]) : null),
});
const AppGroupedField = GroupedFieldStandIn;

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(LeadsPage) }) }), {
    attachTo: document.body,
    global: {
      components: {
        PageContainer: pass(), AppPageHeader, AppTabLine, AppGroupedList, AppGroupedRow, AppButton, AppBottomSheet, AppGroupedField,
        AppContactActions, LeadsLeadSheet, AppStatusDot: StatusDotStandIn, AppStatusPicker: StatusPickerStandIn, Icon: pass("i"), NuxtLink: pass("a"), AppEmptyState: EmptyStandIn,
      },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  phone.value = true;
  leads.value = seed();
  updateRequest.mockClear();
});

describe("leads on a phone", () => {
  it("shows a row per new lead with its source, age and a status dot; no swipe", async () => {
    const w = await mountPage();
    expect(w.get("h1").text()).toBe("Leads");
    expect(w.get("[data-back]").attributes("data-back")).toBe("/demo/admin/requests");
    expect(w.get("[role=tablist]").text()).toContain("New 1");
    const rows = w.findAll("[data-testid=leads-phone-list] [data-lead]");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("Dana Buyer");
    expect(rows[0]!.text()).toContain("Purchase");
    expect(rows[0]!.text()).toContain("3 d");
    expect(rows[0]!.get(".status-dot").attributes("aria-label")).toBe("New");
    expect(w.find("[data-testid=leads-desk-list]").exists()).toBe(false);
    expect(w.html()).not.toMatch(/swipe/i);
    w.unmount();
  });

  it("opens the lead as a sheet with Call · Text · Email and Mark handled", async () => {
    const w = await mountPage();
    await w.get("[data-lead=l1]").trigger("click");
    const sheet = w.get("[data-testid=lead-sheet]");
    expect(sheet.findAll("[data-testid=contact-actions] a").map((a) => a.attributes("href"))).toEqual([
      "tel:5552223333",
      "sms:5552223333",
      "mailto:dana@example.test",
    ]);
    expect(w.get("[data-testid=lead-message]").text()).toBe("Is unit 4 for sale?");
    const handled = w.get("[data-testid=lead-handled]");
    expect(handled.attributes("type")).toBe("button");
    await handled.trigger("click");
    await flushPromises();
    expect(updateRequest).toHaveBeenCalledWith("l1", { status: "resolved" });
    expect(w.find("[data-testid=lead-sheet]").exists()).toBe(false);
    w.unmount();
  });
});

describe("the status dot", () => {
  it("handles a lead from its sheet, and the lead stays open", async () => {
    const w = await mountPage();
    await w.get("[data-lead=l1]").trigger("click");
    expect(w.get("[data-testid=lead-status]").attributes("data-value")).toBe("open");
    await w.get("[data-testid=lead-status] [data-status-option=resolved]").trigger("click");
    await flushPromises();
    expect(updateRequest).toHaveBeenCalledWith("l1", { status: "resolved" });
    expect(w.get("[data-testid=lead-status]").attributes("data-value")).toBe("resolved");
    w.unmount();
  });

  it("handles a lead from its card at the desk", async () => {
    phone.value = false;
    const w = await mountPage();
    await w.get("[data-lead=l1] [data-status-option=resolved]").trigger("click");
    await flushPromises();
    expect(updateRequest).toHaveBeenCalledWith("l1", { status: "resolved" });
    w.unmount();
  });
});

describe("leads at the desk", () => {
  it("keeps the cards with inline links and Mark handled", async () => {
    phone.value = false;
    const w = await mountPage();
    expect(w.find("[data-testid=leads-phone-list]").exists()).toBe(false);
    const card = w.get("[data-testid=leads-desk-list] [data-lead=l1]");
    expect(card.findAll("a").map((a) => a.attributes("href"))).toEqual(["mailto:dana@example.test", "tel:(555) 222-3333"]);
    await card.get("[data-testid=lead-desk-handled]").trigger("click");
    await flushPromises();
    expect(updateRequest).toHaveBeenCalledWith("l1", { status: "resolved" });
    w.unmount();
  });
});
