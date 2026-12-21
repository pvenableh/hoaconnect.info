/**
 * Saving on the record pages: a project, a unit, a rule, an idea, a lead, a
 * task, an approval, a member (docs/spec-saving-state.md). What went wrong:
 *   · a save rereads the record, and the whole page turned into a spinner;
 *   · a refused change stayed on screen as if it had been saved;
 *   · Delete, and Request removal, could be pressed again while they ran;
 *   · a pet, vehicle or lease that failed to save left its button spinning for
 *     good, so everything had to be typed again;
 *   · a lead that failed said nothing.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, getCurrentInstance, h, onMounted, onUnmounted, ref, resolveComponent, shallowRef, toRef, useId, useSlots, useTemplateRef } from "vue";
import { gate, openScreen } from "../helpers/saving-page";
import { useSaveConflict, useSaveGuard as realSaveGuard } from "#core/app/composables/useSaveGuard";
const presence: any[][] = [];
vi.stubGlobal("useMemberNames", () => ({ nameOf: () => "" }));
vi.stubGlobal("useEditingPresence", (...a: any[]) => (presence.push(a), { others: { value: [] } }));
const memberUpdate = vi.fn();
vi.stubGlobal("useSaveGuard", realSaveGuard);

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const { toast } = await import("vue-sonner");

const api = {
  setStatus: vi.fn(), removeProject: vi.fn(), updatePet: vi.fn(), removeRule: vi.fn(), createRule: vi.fn(), removeIdea: vi.fn(),
  updateRequest: vi.fn(), updateTask: vi.fn(), removeTask: vi.fn(), submitChange: vi.fn(),
};
const status = ref("success");
const routeHash = { value: "" };
const confirm = vi.fn(async () => true);
const prompt = vi.fn();
const $fetch = vi.fn(async (_u: string, _o?: any): Promise<any> => ({}));

vi.mock("#core/app/composables/useProjects", async (real) => ({
  ...(await real<any>()),
  useProjects: () => ({ getOne: async () => ({ id: "x1", title: "Roof", status: "planning" }), setStatus: api.setStatus, remove: api.removeProject }),
}));
vi.mock("#core/app/composables/useTasks", async (real) => ({
  ...(await real<any>()),
  useTasks: () => ({ list: async () => [{ id: "x1", title: "Mow", status: "todo", priority: "low" }], update: api.updateTask, remove: api.removeTask }),
}));
vi.mock("#core/app/composables/useIdeas", async (real) => ({
  ...(await real<any>()),
  useIdeas: () => ({ categories: async () => [], get: async () => ({ idea: { id: "x1", title: "Bench" }, can: { canDelete: true }, images: [], history: [] }), remove: api.removeIdea, imageUrl: () => "" }),
}));

for (const [name, value] of Object.entries({
  getCurrentInstance, onMounted, onUnmounted, resolveComponent, shallowRef, toRef, useId, useSlots, useTemplateRef, $fetch,
  onBeforeUnmount: () => {},
  definePageMeta: () => {},
  useHead: () => {},
  navigateTo: vi.fn(async () => {}),
  usePhoneLayout: () => ref(false),
  useMediaQuery: () => ref(false),
  useWidthClass: () => ({ isCompact: ref(false) }),
  useSharedElement: () => ({}),
  refDebounced: (r: any) => r,
  useCreateIntent: () => {},
  useRoute: () => ({ params: { id: "x1" }, query: {}, hash: routeHash.value }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useConfirm: () => ({ confirm, prompt }),
  useSelectedOrg: async () => ({ selectedOrgId: ref("org1"), currentOrg: ref(null), isAdmin: ref(true) }),
  useOrgNavigation: () => ({ buildOrgPath: (p: string) => p, navigateToOrg: vi.fn() }),
  useCapabilities: () => ({ can: () => false, load: async () => {} }),
  useModules: () => ({ isEnabled: () => true }),
  useDirectusItems: () => ({ list: async () => [], update: memberUpdate }),
  useDirectusFiles: () => ({ getUrl: () => "", getAuthUrl: () => "", upload: vi.fn() }),
  useDirectusAuth: () => ({ user: ref({ id: "u1" }) }),
  useDirectMessages: () => ({ startDirectMessage: vi.fn() }),
  useSpaces: () => ({ list: async () => ({ canRun: false, spaces: [] }), release: vi.fn() }),
  useAiContext: () => ({ setContext: vi.fn(), clearContext: vi.fn() }),
  useDecisionsBase: () => ({ editor: () => "", page: () => "" }),
  useRequests: () => ({ list: async () => [], updateRequest: api.updateRequest }),
  useCurrentDomainAccess: () => ({
    managerCan: () => true,
    isAdminOfCurrentDomain: { value: true },
    isBoardMemberOfCurrentDomain: { value: false },
    isPropertyManagerOfCurrentDomain: { value: false },
  }),
  useInquiries: () => ({ list: async () => [] }),
  useUserSession: () => ({ user: ref({ id: "u1" }) }),
  useGovernance: () => ({
    search: async () => [], listRules: async () => [{ id: "r1", title: "Quiet hours", category: "rule", status: "published" }], getRule: async () => ({}),
    createRule: api.createRule, updateRule: vi.fn(), removeRule: api.removeRule, GOVERNANCE_CATEGORIES: [{ value: "rule", label: "Rule" }],
  }),
  useChangeRequests: () => ({ fetchHousehold: async () => ({ member: {}, pendingRequests: [], pets: [], vehicles: [], units: [] }), submitChange: api.submitChange, uploadLeaseDocument: vi.fn(), requestDocumentUrl: () => "" }),
  useUnitRecords: () => ({
    fetchRecords: async () => ({ access: "admin", canManage: true, unit: { id: "x1", unit_number: "101", status: "active" }, occupants: [], pets: [], vehicles: [], leases: [] }),
    split: () => ({ current: [], history: [] }), updatePet: api.updatePet, uploadLeaseDocument: vi.fn(), endRecord: vi.fn(),
  }),
  useAsyncData: async (_k: unknown, fn: () => Promise<unknown>) => {
    const data = ref(await fn());
    return { data, status, error: ref(null), refresh: vi.fn(async () => void (data.value = await fn())) };
  },
})) vi.stubGlobal(name, value);

const screens: Record<string, () => Promise<any>> = {
  "pages/[slug]/admin/projects/[id]": () => import("../../app/pages/[slug]/admin/projects/[id].vue"),
  "pages/[slug]/admin/units/[id]": () => import("../../app/pages/[slug]/admin/units/[id].vue"),
  "pages/[slug]/admin/leads": () => import("../../app/pages/[slug]/admin/leads.vue"),
  "pages/[slug]/profile/index": () => import("../../app/pages/[slug]/profile/index.vue"),
  "pages/[slug]/requests/index": () => import("../../app/pages/[slug]/requests/index.vue"),
  "pages/[slug]/manage/inquiries/index": () => import("../../app/pages/[slug]/manage/inquiries/index.vue"),
  "pages/[slug]/rules/index": () => import("../../app/components/library/RulesTab.vue"),
  "pages/[slug]/ideas/[id]": () => import("../../app/pages/[slug]/ideas/[id].vue"),
  "components/App/ResourceIndex": () => import("../../app/components/App/ResourceIndex.vue"),
  "components/panels/MemberPanel": () => import("../../app/components/panels/MemberPanel.vue"),
  "components/panels/TaskPanel": () => import("../../app/components/panels/TaskPanel.vue"),
  "components/panels/ApprovalPanel": () => import("../../app/components/panels/ApprovalPanel.vue"),
};
const page = async (path: string) => (await screens[path]!()).default;
const open = async (path: string, props = {}, stubs = {}) => openScreen(await page(path), props, stubs);

beforeEach(() => {
  document.body.innerHTML = "";
  status.value = "success";
  routeHash.value = "";
  for (const f of Object.values(api)) f.mockReset().mockResolvedValue({});
  confirm.mockClear();
  prompt.mockReset();
  $fetch.mockReset().mockResolvedValue({ id: "x1", name: "Pat Lee", status: "active", units: [], terms: [], requests: [], balance: 0 });
  vi.mocked(toast.error).mockClear();
  (globalThis as any).useState("selectedOrgId").value = "org1";
});

describe("a reread after a save keeps the page on screen", () => {
  it.each([
    ["pages/[slug]/admin/projects/[id]", "pending", {}],
    ["pages/[slug]/admin/units/[id]", "pending", {}],
    ["pages/[slug]/admin/leads", "pending", {}],
    ["pages/[slug]/profile/index", "pending", {}],
    ["pages/[slug]/requests/index", "pending", {}],
    ["pages/[slug]/manage/inquiries/index", "pending", {}],
    ["components/panels/MemberPanel", "loading", { id: "x1" }],
  ])("%s", async (path, flag, props) => {
    const { state } = await open(path, props);
    expect(flag in state).toBe(true);
    status.value = "pending";
    await flushPromises();
    expect(state[flag]).toBe(false);
  });

  it("rules: the list stays while it is read again after a save", async () => {
    const { w, state } = await open("pages/[slug]/rules/index");
    state.form = { title: "No drones", category: "rule" };
    const spun: boolean[] = [];
    const { watch } = await import("vue");
    watch(() => state.loading, (v) => spun.push(v), { flush: "sync" });
    await state.save();
    await flushPromises();
    expect(api.createRule).toHaveBeenCalledTimes(1);
    expect(spun).toEqual([]);
    w.unmount();
  });
});

describe("member edits with others present (plan §3.1, §3.2)", () => {
  it("announces while the contact sheet is open, and a stale save opens the shared dialog", async () => {
    $fetch.mockReset().mockResolvedValue({ id: "x1", name: "Pat Lee", email: "p@x.test", status: "active", date_updated: "2026-12-18T10:00:00Z", units: [], terms: [], requests: [], balance: 0 });
    const { state } = await open("components/panels/MemberPanel", { id: "x1" });
    const [collection, id, active, org] = presence.at(-1)!;
    expect([collection, id(), org()]).toEqual(["hoa_members", "x1", "org1"]);
    expect(active()).toBe(false);
    state.editContact();
    await flushPromises();
    expect(active()).toBe(true);
    const conflict = Object.assign(new Error("changed"), { statusCode: 409, data: { data: { code: "changed", by: "Dana Lee", at: null } } });
    memberUpdate.mockReset().mockRejectedValueOnce(conflict).mockResolvedValue({ id: "x1", date_updated: "2026-12-18T11:00:00Z" });
    const saved = state.saveContact();
    await flushPromises();
    expect(memberUpdate.mock.calls[0]![3]).toEqual({ date_updated: "2026-12-18T10:00:00Z" });
    expect(useSaveConflict().pending.value).toMatchObject({ by: "Dana Lee" });
    useSaveConflict().choose("mine");
    await saved;
    expect(memberUpdate).toHaveBeenCalledTimes(2);
    expect(memberUpdate.mock.calls[1]![3]).toBeUndefined();
  });
});

describe("a project link to its thread", () => {
  it("opens on Discussion when the bell or the inbox links to #comments", async () => {
    routeHash.value = "#comments";
    const { state } = await open("pages/[slug]/admin/projects/[id]");
    expect(state.tab).toBe("discussion");
  });

  it("opens on Overview otherwise", async () => {
    const { state } = await open("pages/[slug]/admin/projects/[id]");
    expect(state.tab).toBe("overview");
  });
});

describe("one delete, however often it is confirmed", () => {
  it.each([
    ["pages/[slug]/admin/projects/[id]", {}, "onDelete", [], () => api.removeProject],
    ["pages/[slug]/rules/index", {}, "onDelete", [{ id: "r1", title: "Quiet hours" }], () => api.removeRule],
    ["pages/[slug]/ideas/[id]", {}, "onDelete", [], () => api.removeIdea],
    ["pages/[slug]/admin/units/[id]", {}, "deleteUnit", [], () => $fetch],
  ] as const)("%s", async (path, props, verb, args, write) => {
    const { state } = await open(path, props);
    expect(typeof state[verb]).toBe("function");
    const g = gate({});
    $fetch.mockClear();
    (write() as any).mockImplementation(() => g.wait);
    void state[verb](...args);
    void state[verb](...args);
    await flushPromises();
    expect(write()).toHaveBeenCalledTimes(1);
    g.go();
    await flushPromises();
  });

  it("a task, which asks nothing first", async () => {
    const { w } = await open("components/panels/TaskPanel", { id: "x1" }, {
      AppSlideOverShell: defineComponent({ setup: (_, { slots }) => () => h("section", [slots.default?.(), slots.footer?.()]) }),
    });
    const g = gate({});
    api.removeTask.mockImplementation(() => g.wait);
    const del = w.findAll("button").find((b) => b.text().includes("Delete"))!;
    await Promise.all([del.trigger("click"), del.trigger("click")]);
    expect(api.removeTask).toHaveBeenCalledTimes(1);
    g.go();
    await flushPromises();
  });

  it("a verb on the desk's bulk bar runs once", async () => {
    const g = gate({});
    const run = vi.fn(() => g.wait);
    const resource = { selected: ["a"], selectedRows: [], rows: [], columns: [], view: {}, statusItems: [], filters: {}, find: () => null, isSelected: () => true, total: 1, count: 1 };
    const { state } = await open("components/App/ResourceIndex", { resource, title: "Units", noun: { one: "unit", other: "units" }, columns: [] });
    void state.deskAct({ label: "Archive", run });
    void state.deskAct({ label: "Archive", run });
    await flushPromises();
    expect(run).toHaveBeenCalledTimes(1);
    g.go();
    await flushPromises();
  });

  it("a removal request is sent once, and holds its sheet", async () => {
    const { w, state } = await open("pages/[slug]/profile/index");
    const g = gate({});
    api.submitChange.mockImplementation(() => g.wait);
    state.openPetView({ id: "p1", name: "Rex", type: "dog" });
    await flushPromises();
    void state.removeViewing();
    void state.removeViewing();
    await flushPromises();
    expect(api.submitChange).toHaveBeenCalledTimes(1);
    const close = w.findAll(".sheet button").find((b) => b.text() === "Close")!;
    expect(close.attributes("inert")).toBeDefined();
    g.go();
    await flushPromises();
    expect(state.viewing).toBeNull();
  });
});

describe("a change that was refused", () => {
  it("project: the status goes back to what is on file", async () => {
    // The status is the dot before the page's title.
    const AppPageHeader = defineComponent({ setup: (_, { slots }) => () => h("header", slots.lead?.()) });
    const AppStatusPicker = defineComponent({ props: ["modelValue", "options", "saving"], emits: ["update:modelValue"], setup: () => () => h("i") });
    const { w } = await open("pages/[slug]/admin/projects/[id]", {}, { AppPageHeader, AppStatusPicker });
    const dot = w.getComponent(AppStatusPicker);
    api.setStatus.mockRejectedValueOnce(new Error("down"));
    dot.vm.$emit("update:modelValue", "completed");
    await flushPromises();
    expect(api.setStatus).toHaveBeenCalledWith("x1", "completed");
    expect(dot.props("modelValue")).toBe("planning");
  });

  it("task: the priority and the tick go back, and not over a later change", async () => {
    const { state } = await open("components/panels/TaskPanel", { id: "x1" });
    api.updateTask.mockRejectedValueOnce(new Error("down"));
    await state.setField({ priority: "high" })?.catch?.(() => {});
    expect(state.task.priority).toBe("low");
    api.updateTask.mockRejectedValueOnce(new Error("down"));
    await state.onToggle().catch(() => {});
    expect(state.done).toBe(false);
    const g = gate({});
    api.updateTask.mockImplementationOnce(() => g.wait);
    const first = state.setField({ priority: "high" }).catch(() => {});
    await state.setField({ priority: "urgent" });
    g.fail(new Error("down"));
    await first;
    expect(state.task.priority).toBe("urgent");
  });

  it("lead: says why", async () => {
    const { state } = await open("pages/[slug]/admin/leads");
    api.updateRequest.mockRejectedValueOnce({ data: { message: "Not allowed" } });
    await state.setStatus("l1", "resolved").catch(() => {});
    expect(toast.error).toHaveBeenCalledWith("Not allowed");
  });

  it("pet: the form can be sent again with what was typed", async () => {
    const { default: UnitsPetForm } = await import("../../app/components/units/PetForm.vue");
    const { w, state } = await open("pages/[slug]/admin/units/[id]", {}, { UnitsPetForm });
    state.openEdit("pet", { id: "p1", name: "Rex", type: "dog", member_id: { id: "m1" } });
    await flushPromises();
    api.updatePet.mockRejectedValueOnce(new Error("down"));
    const form = w.get(".sheet form");
    await form.trigger("submit");
    await flushPromises();
    expect(toast.error).toHaveBeenCalledWith("down");
    await form.trigger("submit");
    await flushPromises();
    expect(api.updatePet).toHaveBeenCalledTimes(2);
    expect(w.find(".sheet").exists()).toBe(false);
  });

  it("approval: the note is written before its dialog closes, and the panel stays", async () => {
    const { state } = await open("components/panels/ApprovalPanel", { id: "x1" });
    $fetch.mockImplementation(async (_u, o) => {
      if (o?.method === "POST") throw new Error("down");
      return { approval: { id: "x1", kind: "bill", subject: {}, decisions: [], waiting_on: [] } };
    });
    await state.load();
    await flushPromises();
    let refused = "";
    // The person tries, reads the refusal over the note they typed, and gives up.
    prompt.mockImplementation(async (o: any) => (await o.save?.("Too dear").catch((e: Error) => (refused = e.message)), null));
    await state.decide("reject");
    expect(refused).toBe("down");
    expect(toast.success).not.toHaveBeenCalledWith("Rejected");
    expect(state.approval).not.toBeNull();
  });
});
