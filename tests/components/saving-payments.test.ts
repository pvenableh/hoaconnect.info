/**
 * Payments screens while they save (docs/spec-saving-state.md). Each of these
 * went wrong for a person: a total confirmed for a form that had since changed,
 * letter words wiped by emailing a preview, a typed reason emptied by a reread,
 * a section or a whole page blanked after a save, a failure nobody was told of,
 * and a second send or ask made out of a retry. The routes are fakes: nothing
 * is sent.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { config, flushPromises } from "@vue/test-utils";
import { computed, defineComponent, getCurrentInstance, h, nextTick, onBeforeUnmount, onBeforeUpdate, onMounted, reactive, ref, resolveComponent, shallowRef, toRef, useSlots } from "vue";
import { gate, openScreen } from "../helpers/saving-page";
import { droppedRequest } from "../helpers/request-errors";
import { useSaveGuard as realSaveGuard, useSaveConflict } from "#core/app/composables/useSaveGuard";
vi.stubGlobal("useLockNotice", () => ({ value: "" }));
vi.stubGlobal("useEditingPresence", () => ({ others: { value: [] } }));
vi.stubGlobal("useSaveGuard", realSaveGuard);

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("vue-sonner", () => ({ toast }));
vi.mock("#core/app/composables/usePhoneLayout", async () => {
  const { ref } = await import("vue");
  return { usePhoneLayout: () => ref(false) };
});

const route = vi.fn(async (_url: string, _o?: any): Promise<any> => ({}));
const org = ref("org1");
vi.stubGlobal("$fetch", route);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("useHead", () => {});
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true), prompt: vi.fn() }));
vi.stubGlobal("useDirectusItems", () => ({ list: vi.fn(async () => []) }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useSetupBack", () => ref({ to: "/demo/admin/payments", label: "Payments" }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: org, currentOrg: ref({ id: "m1" }) }));
vi.stubGlobal("useModules", () => ({ isEnabled: () => false }));
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useStatementPdf", () => ({ download: async () => {}, busy: ref(false) }));
vi.stubGlobal("useRoute", () => ({ path: "/", query: {}, params: { token: "t1" } }));
vi.stubGlobal("useChargesResource", () => ({ askWaive: vi.fn(), askMove: vi.fn(), saveCorrection: vi.fn(), waivingId: ref(null) }));
config.global.mocks = { chargeMemberName: () => "Bob", chargeCurrency: (n: number) => `$${n}` };

const sent = (url: string) => route.mock.calls.filter((c) => c[0] === url).map((c) => c[1]?.body);

beforeEach(() => {
  route.mockReset();
  route.mockImplementation(async () => ({}));
  toast.error.mockClear();
  document.body.innerHTML = "";
  // A conflict a failed test left open would answer the next one "theirs".
  useSaveConflict().choose("theirs");
});

describe("charges for several homes", () => {
  it("drops a preview worked out for a form that has since changed", async () => {
    const { default: ChargeForm } = await import("../../app/components/Payment/ChargeForm.vue");
    const answer = gate({ count: 2, homes: 2, totalCents: 10000, fund: { id: "f", name: "Operating" }, skipped: [], drafts: [] });
    route.mockImplementation(async (url) => (url === "/api/org/money/charges/bulk" ? answer.wait : { units: [] }));
    const { state } = await openScreen(ChargeForm, { orgId: "org1", members: [], canOne: true, canSeveral: true });
    state.who = "several";
    await flushPromises();
    Object.assign(state.form, { title: "Roof", amount: 50 });
    await nextTick();
    const asking = state.review();
    state.form.amount = 500;
    await nextTick();
    answer.go();
    await asking;
    expect(sent("/api/org/money/charges/bulk")).toHaveLength(1);
    expect(state.preview).toBeNull();
  });
});

describe("a charge's correction", () => {
  it("keeps the typed reason when a reread hands in the same charge again", async () => {
    const { default: Sheet } = await import("../../app/components/Payment/ChargeCorrectionSheet.vue");
    const charge = { id: "c1", title: "Dues", amount: 100, amount_remaining: 100 };
    const props = reactive<Record<string, unknown>>({ open: true, mode: "waive", charge, orgId: "org1" });
    const { state } = await openScreen(Sheet, props);
    state.form.reason = "Storm damage";
    props.charge = { ...charge };
    await flushPromises();
    expect(state.form.reason).toBe("Storm damage");
  });
});

describe("a home's dues", () => {
  it("stay on screen with the new amount when the reread fails", async () => {
    const { default: UnitRate } = await import("../../app/components/Dues/UnitRate.vue");
    let reads = 0;
    route.mockImplementation(async (_u, o) => {
      if (o?.method === "PATCH") return {};
      if (reads++) throw new Error("down");
      return { dues_rate: 400, canEdit: true };
    });
    const { w, state } = await openScreen(UnitRate, { orgId: "org1", unitId: "u1" });
    state.edit();
    state.value = "425";
    await state.save();
    await flushPromises();
    expect(w.find("[data-testid=unit-dues]").exists()).toBe(true);
    expect(state.data.dues_rate).toBe(425);
  });
});

describe("the save check on dues (docs/spec-presence.md §3)", () => {
  const changed = () => Object.assign(new Error("changed"), { statusCode: 409, data: { data: { code: "changed", by: "Dana Board", at: "2026-12-19T10:00:00Z" } } });

  it("a home's rate sends the stamp it loaded; a 409 asks, and Review theirs rereads without saving", async () => {
    const { default: UnitRate } = await import("../../app/components/Dues/UnitRate.vue");
    route.mockImplementation(async (_u, o) => {
      if (o?.method === "PATCH") throw changed();
      return { dues_rate: 400, canEdit: true, date_updated: "2026-12-18T09:00:00Z" };
    });
    const { state } = await openScreen(UnitRate, { orgId: "org1", unitId: "u1" });
    state.edit();
    state.value = "425";
    const saving = state.save();
    await flushPromises();
    expect(sent("/api/org/money/unit-rates").filter(Boolean)[0].rates[0]).toEqual({ unitId: "u1", dues_rate: 425, expect: { date_updated: "2026-12-18T09:00:00Z" } });
    const conflict = useSaveConflict();
    expect(conflict.pending.value).toMatchObject({ by: "Dana Board" });
    conflict.choose("theirs");
    await saving;
    await flushPromises();
    expect(state.data.dues_rate).toBe(400);
    expect(route.mock.calls.filter((c) => c[1]?.method === "PATCH")).toHaveLength(1);
  });

  it("Pause on a dues group sends its first row's stamp", async () => {
    const { default: List } = await import("../../app/components/Dues/RecurringList.vue");
    const AppDataTable = defineComponent({ setup: () => () => h("div") });
    const schedules = [{ id: "s1", title: "Dues", status: "active", amount: 400, cadence: "monthly", date_updated: "2026-12-18T09:00:00Z" }];
    const { state, inner } = await openScreen(List, { orgId: "org1", schedules, canBill: true }, { AppDataTable });
    const group = state.groups[0];
    await state.setStatus(group, "pause", "paused");
    await flushPromises();
    expect(sent("/api/org/money/schedules/s1")[0]).toEqual({ orgId: "org1", status: "paused", expect: { date_updated: "2026-12-18T09:00:00Z" } });
    expect(inner.emitted("changed")).toHaveLength(1);
  });

  it("Cancel on a group someone changed asks first; Save mine anyway sends again without the stamp", async () => {
    const { default: List } = await import("../../app/components/Dues/RecurringList.vue");
    const AppDataTable = defineComponent({ setup: () => () => h("div") });
    let first = true;
    route.mockImplementation(async (_u, o) => {
      if (o?.method === "PATCH" && first) {
        first = false;
        throw changed();
      }
      return {};
    });
    const schedules = [{ id: "s1", title: "Dues", status: "active", amount: 400, cadence: "monthly", date_updated: "2026-12-18T09:00:00Z" }];
    const { state, inner } = await openScreen(List, { orgId: "org1", schedules, canBill: true }, { AppDataTable });
    const pressing = state.setStatus(state.groups[0], "cancel", "canceled");
    await flushPromises();
    useSaveConflict().choose("mine");
    await pressing;
    await flushPromises();
    const bodies = sent("/api/org/money/schedules/s1");
    expect(bodies).toHaveLength(2);
    expect(bodies[0].expect).toEqual({ date_updated: "2026-12-18T09:00:00Z" });
    expect(bodies[1]).toEqual({ orgId: "org1", status: "canceled" });
    expect(inner.emitted("changed")).toHaveLength(1);
  });
});

describe("adopting a budget (docs/spec-presence.md §3)", () => {
  it("sends the budget's stamp; a 409 Review theirs closes the sheet and rereads", async () => {
    const { default: Sheet } = await import("../../app/components/Finance/BudgetAdoptSheet.vue");
    route.mockImplementation(async () => {
      throw Object.assign(new Error("changed"), { statusCode: 409, data: { data: { code: "changed", by: null, at: null } } });
    });
    const props = { orgId: "org1", budgetId: "b1", dateUpdated: "2026-12-18T09:00:00Z", today: "2026-12-19", reportsOn: false, open: true };
    const { state, inner } = await openScreen(Sheet, props);
    const adopting = state.adopt();
    await flushPromises();
    const body = route.mock.calls[0]![1].body as FormData;
    expect(body.get("expect_date_updated")).toBe("2026-12-18T09:00:00Z");
    useSaveConflict().choose("theirs");
    await adopting;
    await flushPromises();
    expect(inner.emitted("adopted")).toHaveLength(1);
    expect(inner.emitted("update:open")?.at(-1)).toEqual([false]);
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("the dues schedules", () => {
  it("stay listed while they are read again after a pause", async () => {
    const { default: List } = await import("../../app/components/Dues/RecurringList.vue");
    const AppDataTable = defineComponent({ props: ["loading"], setup: (p) => () => h("div", { class: "table", "data-loading": String(!!p.loading) }) });
    const schedules = [{ id: "s1", title: "Dues", status: "active", amount: 400, cadence: "monthly" }];
    const props = reactive<Record<string, unknown>>({ orgId: "org1", schedules: [], canBill: true, loading: true });
    const { w } = await openScreen(List, props, { AppDataTable });
    const loading = () => w.get(".table").attributes("data-loading");
    expect(loading()).toBe("true");
    Object.assign(props, { loading: false, schedules });
    await flushPromises();
    expect(loading()).toBe("false");
    props.loading = true;
    await flushPromises();
    expect(loading()).toBe("false");
  });
});

describe("the charges table", () => {
  it("keeps its rows while they are read again after Mark Paid", async () => {
    vi.stubGlobal("shallowRef", shallowRef);
    vi.stubGlobal("toRef", toRef);
    vi.stubGlobal("useSlots", useSlots);
    vi.stubGlobal("getCurrentInstance", getCurrentInstance);
    vi.stubGlobal("onBeforeUpdate", onBeforeUpdate);
    vi.stubGlobal("useSharedElement", () => ({ nameFor: () => undefined, start: vi.fn(), clear: vi.fn() }));
    vi.stubGlobal("useWidthClass", () => ({ isCompact: ref(false) }));
    vi.stubGlobal("useLongPress", () => ({ handlers: {}, on: {} }));
    vi.stubGlobal("useAppSlideOver", () => ({ open: vi.fn(), close: vi.fn() }));
    const { default: Index } = await import("../../app/components/App/ResourceIndex.vue");
    const AppDataTable = defineComponent({ props: ["loading"], setup: (p) => () => h("div", { class: "table", "data-loading": String(!!p.loading) }) });
    const row = { id: "c1" };
    const resource = reactive({
      pending: true, total: 0, count: 0, visible: [] as unknown[], selected: [], statusItems: [], filters: {}, search: "", status: "all",
      openId: null, panel: null, isFiltered: false, keyOf: (r: any) => r.id, find: () => row, isSelected: () => false,
    });
    const { w } = await openScreen(Index, { resource, columns: [], noun: { one: "charge", other: "charges" } }, { AppDataTable });
    const loading = () => w.get(".table").attributes("data-loading");
    expect(loading()).toBe("true");
    Object.assign(resource, { pending: false, total: 1, count: 1, visible: [row] });
    await flushPromises();
    resource.pending = true;
    await flushPromises();
    expect(loading()).toBe("false");
  });
});

describe("fees that will post", () => {
  it("Skip stays held until the list is read again", async () => {
    const { default: WillPost } = await import("../../app/components/Payment/WillPost.vue");
    const line = { kind: "late_fee", parentId: "c1", period: "2026-12", cents: 2500, memberId: "m1", unitId: "u1", unit: "12", name: "Bob", label: "Late fee" };
    const reread = gate({ rows: [], canSkip: true });
    let reads = 0;
    route.mockImplementation(async (url) => (url.endsWith("/skip") ? {} : reads++ ? reread.wait : { rows: [line], canSkip: true }));
    const { w } = await openScreen(WillPost, { orgId: "org1" }, { AppGroupedRow: defineComponent({ setup: (_, { slots }) => () => h("div", slots.trailing?.()) }) });
    const skip = () => w.get("[data-testid=will-post-skip]");
    await skip().trigger("click");
    await flushPromises();
    expect(skip().text()).toBe("Skipping…");
    await skip().trigger("click");
    await flushPromises();
    expect(sent("/api/org/money/will-post/skip")).toHaveLength(1);
    reread.go();
    await flushPromises();
    expect(w.find("[data-testid=will-post]").exists()).toBe(false);
  });
});

describe("statements by email", () => {
  it("hold their sheet while they send: closing and opening it made a new key, and a second email", async () => {
    const { default: Sheet } = await import("../../app/components/Payment/DeskStatementSheet.vue");
    const answer = gate({ sent: 1, failed: 0, skipped: { noEmail: 0, notFound: 0 }, remaining: [] });
    route.mockImplementation(async () => answer.wait);
    const { w, state } = await openScreen(Sheet, { open: true, orgId: "org1", households: [{ memberId: "m1", name: "Bob" }] });
    const sending = state.send();
    await flushPromises();
    const scope = w.get("[data-saving-scope]").element;
    expect(scope.hasAttribute("data-saving-active")).toBe(true);
    expect(w.get("[data-testid=desk-statement-send]").text()).toBe("Sending…");
    answer.go();
    await sending;
    expect(scope.hasAttribute("data-saving-active")).toBe(false);
  });
});

describe("a payment plan", () => {
  it("asking to end again after a failure is the same ask", async () => {
    const { default: PlanCard } = await import("../../app/components/Payment/PlanCard.vue");
    const plan = { id: "p1", status: "active", autopay: false, installments: [], covered: [], totalCents: 0, paidCents: 0 };
    const { state } = await openScreen(PlanCard, { plan, orgId: "org1" });
    state.reason = "Moved away";
    route.mockRejectedValueOnce(new Error("timeout"));
    await state.askToEnd();
    await state.askToEnd();
    const asks = sent("/api/org/money/payment-plans/p1/end");
    expect(asks).toHaveLength(2);
    expect(asks[1].clientKey).toBe(asks[0].clientKey);
  });

  it("a save on it rereads the owner's page without blanking it", async () => {
    const status = ref("success");
    const statement = { charges: [], credit: 0, units: [] };
    vi.stubGlobal("useAsyncData", async (key: string) => ({
      data: computed(() => (key.startsWith("member-payments") ? statement : key.startsWith("member-funds") ? { funds: [] } : [])),
      status,
      refresh: () => {},
    }));
    const { default: Page } = await import("../../app/pages/[slug]/payments/index.vue");
    const { state } = await openScreen(Page);
    expect(state.pending).toBe(false);
    status.value = "pending";
    await nextTick();
    expect(state.pending).toBe(false);
  });
});

describe("the launch letter", () => {
  const server = () => ({
    community: "Elm", canWrite: true, privateTo: null, words: { subject: "Hello", intro: "Old", signOff: "Board" },
    kit: { id: "k1", asOf: null, households: 1, lettersOnly: 0, totalCents: 100, previewedAt: null, changed: false, emailId: null },
    checks: [], households: [{ memberId: "m1", names: "Bob", units: "12", toPayNowCents: 100, letterOnly: false, hasCode: true }], parts: 1, send: null,
  });
  async function open() {
    const data = ref<any>(server());
    vi.stubGlobal("useAsyncData", async () => ({ data, error: ref(null), refresh: async () => void (data.value = server()) }));
    const { default: Page } = await import("../../app/pages/[slug]/admin/payments/launch.vue");
    return { data, ...(await openScreen(Page)) };
  }

  it("Email Me This Preview keeps unsaved words and the open preview", async () => {
    const { state } = await open();
    await state.preview();
    state.words.intro = "Not saved yet";
    await state.mailPreview();
    await flushPromises();
    expect(sent("/api/org/setup/launch-kit/k1/preview-email")).toHaveLength(1);
    expect(state.words.intro).toBe("Not saved yet");
    expect(state.shown?.memberId).toBe("m1");
  });

  it("another community's words replace them", async () => {
    const { state, data } = await open();
    state.words.intro = "Not saved yet";
    org.value = "org2";
    data.value = { ...server(), words: { subject: "Hi", intro: "Theirs", signOff: "Them" } };
    await flushPromises();
    org.value = "org1";
    expect(state.words.intro).toBe("Theirs");
  });
});

describe("autopay from a pay link", () => {
  it("a failure is said over the button, which can be pressed again", async () => {
    const { default: Card } = await import("../../app/components/Payment/PayLinkAutopay.vue");
    route.mockRejectedValueOnce(droppedRequest());
    route.mockResolvedValueOnce({ next: "check_email" });
    const { w } = await openScreen(Card, { token: "t1", hasAccount: false });
    await w.get("[data-testid=paylink-account]").trigger("click");
    await flushPromises();
    expect(w.text()).toContain("Try again in a few minutes.");
    await w.get("[data-testid=paylink-account]").trigger("click");
    await flushPromises();
    expect(w.text()).toContain("Check your email");
  });
});

describe("a milestone approval", () => {
  it("only the pressed answer says it is saving", async () => {
    const answer = gate({});
    vi.stubGlobal("useAsyncData", async () => ({ data: ref({ title: "Plan", approvals: [] }), error: ref(null), pending: ref(false), status: ref("success") }));
    vi.stubGlobal("useFetch", async () => ({ data: ref({ title: "Plan", approvals: [] }), error: ref(null), pending: ref(false), status: ref("success") }));
    const { default: Page } = await import("../../app/pages/approve/[token].vue");
    route.mockImplementation(async (_u, o) => (o?.method === "POST" ? answer.wait : { title: "Plan" }));
    const { w, state } = await openScreen(Page);
    state.name = "Dana";
    const deciding = state.decide("rejected");
    await flushPromises();
    expect(w.findAll("button").map((b) => b.text())).toEqual(["Sending…", "Approve"]);
    answer.go();
    await deciding;
  });
});

describe("the home's proposals", () => {
  it("an approval that fails says so and keeps its review open", async () => {
    const down = async () => {
      throw Object.assign(new Error("no"), { data: { message: "It was already decided." } });
    };
    const list = ref<any[]>([]);
    vi.stubGlobal("useHomeNeeds", () => ({ roles: ref(["admin"]), sources: [], rows: ref({}), stackApi: { approve: down, stacks: ref({}), busyId: ref(null) } }));
    vi.stubGlobal("useNeeds", () => ({ cards: list, all: list, listOnly: list, settled: ref(true), caughtUp: ref(false), canUndo: ref(false), complete: vi.fn() }));
    vi.stubGlobal("useAppSlideOver", () => ({ open: vi.fn() }));
    vi.stubGlobal("useDirectorLayer", () => ({ proposeFromNotice: vi.fn(), proposingId: ref(null), proposeError: ref(null) }));
    vi.stubGlobal("useHomeTiles", () => ({ tiles: ref([]), editing: ref(false), atCap: ref(false), offer: ref({ catalog: [] }), flush: vi.fn() }));
    vi.stubGlobal("useHomeTileValues", () => ({ tiles: ref([]), caughtUpFacts: vi.fn(), facts: () => [], settled: () => true }));
    vi.stubGlobal("useAccountAppPrefs", () => ({ settled: ref(true), prefs: ref(null), load: vi.fn() }));
    vi.stubGlobal("useAiAccess", () => ({ can: () => false }));
    vi.stubGlobal("useHomeAmbient", () => ({ on: ref(false), style: ref("off") }));
    const { default: Page } = await import("../../app/components/Home/Page.vue");
    const { state } = await openScreen(Page, { roleContext: null, organizationId: "org1", title: "Home" });
    state.proposal = { id: "p1", title: "Send a notice" };
    await state.onProposal("approve", "p1");
    expect(toast.error).toHaveBeenCalledWith("It was already decided.");
    expect(state.proposal).not.toBeNull();
  });
});
