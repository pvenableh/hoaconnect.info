/** A contract's renewal terms in the form, and where it stands on the vendor page (docs/spec-contract-alerts.md). Made-up data. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import * as vue from "vue";
import { defineComponent, h, ref, Suspense } from "vue";
import RecordSheet from "../../app/components/Vendors/RecordSheet.vue";
import VendorPage from "../../app/pages/[slug]/admin/vendors/[id].vue";

const paper = vi.hoisted(() => ({ may: false }));
vi.mock("~/components/projects/paper-wizard-access", () => ({ usePaperWizardAccess: () => ({ may: { value: paper.may }, mayOn: () => paper.may }) }));
for (const k of ["computed", "ref", "watch", "shallowRef"] as const) vi.stubGlobal(k, vue[k]);
const post = vi.fn(async (_url: string, _o: any) => ({}));
const state: { data: any } = { data: null };
vi.stubGlobal("$fetch", post);
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));
vi.stubGlobal("useSaving", () => ({ root: ref(null), is: () => false, run: (a: any, b?: any) => (b ?? a)() }));
const meta = vi.fn();
vi.stubGlobal("definePageMeta", meta);
vi.stubGlobal("useRoute", () => ({ params: { id: "v1", slug: "oak" }, query: {} }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("o1") }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/oak${p}` }));
vi.stubGlobal("useDirectusItems", () => ({ update: vi.fn() }));
vi.stubGlobal("useAsyncData", async () => ({ data: ref(state.data), status: ref("success"), error: ref(null), refresh: vi.fn() }));

const slot = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs as any, [slots.default?.(), slots.footer?.()]) });
const header = defineComponent({ props: ["title", "backTo", "more", "primary"], setup: (p) => () => h("header", { "data-back": p.backTo }, JSON.stringify([p.more, p.primary])) });
const input = defineComponent({ props: ["modelValue"], emits: ["update:modelValue"], setup: (p, { emit }) => () => h("input", { value: p.modelValue, onInput: (e: any) => emit("update:modelValue", e.target.value) }) });
const stubs = {
  AppBottomSheet: slot(), AppButton: slot("button"), Label: slot("label"), AppInput: input, AppTextarea: input, DateInput: input,
  PageContainer: slot(), AppPageHeader: header, AppGroupedList: slot(), AppGroupedRow: true, AppStatusDot: true, AppEmptyState: true, Icon: true, NuxtLink: true,
  ProjectsPaperWizard: true, VendorsContactSheet: true, VendorsRecordSheet: true, VendorsRecordPaymentsSheet: true,
};

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const contract = (over = {}) => ({
  id: "k1", kind: "contract", title: "Elevator maintenance", outcome: "accepted", amount: null, amountPer: "once", datedOn: null, startsOn: null, endsOn: inDays(100), summary: null, file: null, project: null,
  renewal: "renews", renewsMonths: 12, noticeByDays: 90, noticeFromDays: 120, handledTerm: null, handledAs: null, alsoTell: null, payments: [], ...over,
});
beforeEach(() => post.mockClear());

describe("the form", () => {
  const open = async (over = {}, props = {}) => {
    const w = mount(RecordSheet, { props: { open: false, orgId: "o1", vendorId: "v1", record: contract(over) as any, projects: [], people: [{ id: "u1", name: "Pat Diaz" }], alerts: true, ...props }, global: { stubs } });
    await w.setProps({ open: true });
    return w;
  };
  it("sends the terms, and asks for notice days only when it renews by itself", async () => {
    const w = await open();
    await w.get('[data-testid="record-tell"]').setValue("u1");
    await w.get("form").trigger("submit");
    const body = post.mock.calls[0]![1].body as FormData;
    expect(Object.fromEntries([...body.entries()])).toMatchObject({ renewal: "renews", renewsMonths: "12", noticeByDays: "90", noticeFromDays: "120", alsoTell: "u1" });
    await w.get('[data-testid="record-renewal"]').setValue("ends");
    expect(w.find('[data-testid="record-notice-by"]').exists()).toBe(false);
  });
  it("says what is wrong once a save is tried, and sends nothing", async () => {
    const w = await open({ noticeFromDays: 30 });
    expect(w.find('[data-testid="record-terms-problem"]').exists()).toBe(false);
    await w.get("form").trigger("submit");
    expect(w.get('[data-testid="record-terms-problem"]').text()).toContain("first day to give notice");
    expect(post).not.toHaveBeenCalled();
  });
  it("is as before for a proposal, and until the fields are there", async () => {
    expect((await open({ kind: "proposal" })).find('[data-testid="record-renewal"]').exists()).toBe(false);
    expect((await open({}, { alerts: false })).find('[data-testid="record-renewal"]').exists()).toBe(false);
  });
});

describe("the vendor page", () => {
  const page = async (over = {}, who = {}) => {
    state.data = {
      ready: true, canEdit: true, isAdmin: true, contractAlerts: true, vendor: { id: "v1", label: "Lift Co", status: "active" }, standing: "hired", people: [], records: [contract(over)],
      payments: [], totals: { paid: 0, received: 0 }, projects: [], projectChoices: [], tellChoices: [], ...who,
    };
    const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(VendorPage) }) }), { global: { stubs } });
    await flushPromises();
    return w;
  };
  it("has the paper wizard for a board seat, who changes nothing else here", async () => {
    paper.may = true;
    const w = await page({}, { canEdit: false, isAdmin: false });
    expect(w.find("projects-paper-wizard-stub").exists()).toBe(true);
    expect(w.find("vendors-record-sheet-stub").exists()).toBe(false);
    paper.may = false;
  });
  it("says how to stop it and takes the board's decision", async () => {
    const w = await page();
    expect(w.get('[data-testid="contract-standing"]').text()).toContain("To stop it, give notice from");
    await w.get('[data-testid="contract-notice"]').trigger("click");
    expect(post).toHaveBeenCalledWith("/api/org/vendors/v1/records/k1/handled", { method: "POST", body: { orgId: "o1", as: "notice" } });
  });
  it("once decided, offers only to take it back", async () => {
    const w = await page({ handledTerm: inDays(100), handledAs: "kept" });
    expect(w.text()).toContain("You are keeping it for the next term.");
    expect(w.find('[data-testid="contract-keep"]').exists()).toBe(false);
    await w.get('[data-testid="contract-undo"]').trigger("click");
    expect(post.mock.calls[0]![1].body.as).toBeNull();
  });
  it("links a project to the page each person may open", async () => {
    const linked = { projects: [{ id: "p1", title: "Lift", role: null }] };
    const over = { project: { id: "p1", title: "Lift" } };
    const links = async (who: object) => (await page(over, { ...linked, ...who })).html().match(/\/oak[^"]*\/p1/g);
    expect(await links({})).toEqual(["/oak/admin/projects/p1", "/oak/admin/projects/p1"]);
    expect(await links({ canEdit: false, isAdmin: false })).toEqual(["/oak/projects/p1", "/oak/projects/p1"]);
  });
  it("opens for a board member to read: no buttons, no editing, and back to the list they have", async () => {
    const w = await page({}, { canEdit: false, isAdmin: false });
    expect(w.find('[data-testid="contract-standing"]').exists()).toBe(true);
    expect(w.find('[data-testid="contract-keep"]').exists()).toBe(false);
    expect(w.get("header").attributes("data-back")).toBe("/oak/vendors");
    expect(w.get("header").text()).toBe("[[],null]");
    expect(w.html()).not.toContain("Add the people you call");
    expect(w.html()).toContain("An admin can add the people");
  });
});
