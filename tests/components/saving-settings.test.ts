/**
 * What the Settings screens, a support request and a member's posting pause did
 * around a save (docs/spec-saving-state.md): Public site went blank and dropped
 * an unsaved address; a switch flipped back when another's reply came; an open
 * sheet was refilled under the person; a cancelled sender name was sent with
 * the from address; a refused limit and a refused new name were thrown away;
 * Pause, Status and Priority could be sent twice; and Set up payouts came back
 * to life while the browser was still leaving. Each case fails on the code
 * before useSaving.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref, Suspense, type Ref } from "vue";
import AppButton from "~/components/App/Button.vue";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock("vue-sonner", () => ({ toast }));

type Call = { url: string; method: string; body: any };
let calls: Call[] = [];
let answer: (c: Call) => unknown = () => ({});
const writes = () => calls.filter((c) => c.method !== "GET");
vi.stubGlobal("$fetch", (url: string, o: any = {}) => {
  const c = { url, method: o.method ?? "GET", body: o.body };
  calls.push(c);
  return (async () => answer(c))();
});
function held<T = unknown>() {
  let done!: (v: T) => void;
  let fail!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => ((done = a), (fail = b)));
  return { promise, done, fail };
}
const refusal = (message: string) => Object.assign(new Error(message), { data: { message } });

/** Reads that the tests fill; `refresh` runs the handler again. */
const loaded = (handler: () => Promise<unknown>, opts: any = {}) => {
  const data = ref(opts.default?.() ?? null) as Ref<unknown>;
  const status = ref("pending");
  const refresh = async () => {
    status.value = "pending";
    data.value = await handler();
    status.value = "success";
  };
  const first = refresh();
  const out = { data, status, error: ref(null), refresh, pending: computed(() => status.value === "pending") };
  return Object.assign(first.then(() => out), out);
};
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("useHead", () => {});
vi.stubGlobal("useSeoMeta", () => {});
vi.stubGlobal("useAsyncData", (_k: unknown, handler: () => Promise<unknown>, opts: any) => loaded(handler, opts));
const rulesOnFile = ref<Record<string, unknown> | null>(null);
vi.stubGlobal("useFetch", (url: string | (() => string)) => (typeof url === "function" ? loaded(() => ($fetch as any)(url())) : { data: rulesOnFile }));
vi.stubGlobal("useRoute", () => ({ params: { slug: "acme", id: "s1" }, query: {}, path: "/acme/admin" }));
vi.stubGlobal("useRouter", () => ({ replace: vi.fn() }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p, navigateToOrg: vi.fn() }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { mainDomain: "app.test", appUrl: "https://app.test", fromEmail: "noreply@app.test" } }));
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useUnsavedWork", () => ({ guardUnsaved: () => {} }));
vi.stubGlobal("useAiAccess", () => ({ reload: vi.fn() }));
vi.stubGlobal("usePaymentsMode", () => ({ testMode: ref(false) }));
vi.stubGlobal("MODULE_GROUPS", [{ label: "Community", description: "", modules: [{ key: "ideas", label: "Ideas", description: "" }, { key: "polls", label: "Polls", description: "" }] }]);
const orgRow = { id: "org1", external_url: "", custom_domain: "acme.test", domain_verified: false, domain_config: { record_name: "_hoa", record_value: "x" }, domain_type: "apex" } as Record<string, unknown>;
let readOrg: () => Promise<unknown> = async () => ({ ...orgRow });
vi.stubGlobal("useDirectusItems", () => ({ get: () => readOrg(), update: vi.fn(async (_id: string, p: unknown) => p) }));
const promptMock = vi.fn();
vi.stubGlobal("useConfirm", () => ({ confirm: async () => true, alert: async () => {}, prompt: promptMock }));
const connections = { setup: vi.fn(), update: vi.fn(), remove: vi.fn(), test: vi.fn(), setAddon: vi.fn() };
vi.stubGlobal("useConnections", () => connections);
vi.stubGlobal("connectionErrorOf", (e: any, fallback: string) => ({ message: e?.data?.message ?? fallback }));

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, Object.values(slots).map((s) => s?.({}))) });
const Field = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("input", { ...attrs, value: p.modelValue ?? "", onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const AppSwitch = defineComponent({
  inheritAttrs: false,
  props: ["modelValue", "disabled"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("button", { ...attrs, role: "switch", disabled: p.disabled || undefined, "aria-checked": String(!!p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const AppSegmentedControl = defineComponent({
  props: ["items", "modelValue", "label"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("div", { "data-control": p.label, "data-value": p.modelValue }, (p.items as any[]).map((i) => h("button", { type: "button", "data-item": i.value, disabled: i.disabled || undefined, onClick: () => emit("update:modelValue", i.value) }, i.label))),
});
const ActionButton = defineComponent({ inheritAttrs: false, props: ["pressed"], setup: (p, { slots, attrs }) => () => h("button", { type: "button", "aria-pressed": String(!!p.pressed), ...attrs }, slots.default?.()) });
const AppGroupedRow = defineComponent({ inheritAttrs: false, props: ["title", "meta"], setup: (p, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, [p.title, " ", p.meta, slots.trailing?.()]) });
const AppBottomSheet = defineComponent({ props: ["open", "title"], setup: (p, { slots }) => () => (p.open ? h("section", { class: "sheet", "data-saving-scope": "" }, [slots.default?.(), slots.footer?.()]) : null) });
const Item = defineComponent({ inheritAttrs: false, emits: ["select"], setup: (_, { slots, attrs, emit }) => () => h("button", { ...attrs, role: "menuitem", onClick: () => emit("select") }, slots.default?.()) });
const components = {
  AppButton, AppInput: Field, AppTextarea: Field, AppSwitch, AppSegmentedControl, ActionButton, AppGroupedRow, AppBottomSheet, DropdownMenuItem: Item,
  ...Object.fromEntries(["PageContainer", "AppPageHeader", "AppGroupedList", "AppGroupedField", "AppStatusDot", "AppEmptyState", "AppTabLine", "Label", "Icon", "NuxtLink", "DropdownMenu", "DropdownMenuTrigger", "AppDropdownMenuContent", "DropdownMenuSeparator", "AppDialogContent", "OpsShell", "AppDeskOnly"].map((n) => [n, pass()])),
};
const stubs = {
  ...Object.fromEntries(["FinanceLevelPicker", "SettingsAiAccess", "SettingsMeetingAudienceDefault", "SettingsConnectPayoutsCard", "SettingsPayLinksSection", "SettingsManagerChargeAsks", "LawPresetSuggestion", "PaymentCollectionRulesPresetSheet", "PaymentStripeModeBadge", "SupportAttachmentPicker", "SupportAttachmentList", "ConnectionsConnectionSheet", "ConnectionsConnectionAudit", "MembersAiAccessLines", "MembersAiAccessSheet", "AiAccessLines", "AiAccessSheet", "Dialog"].map((n) => [n, true])),
};

const open: VueWrapper[] = [];
async function show(load: () => Promise<{ default: unknown }>, props: Record<string, unknown> = {}) {
  const C = (await load()).default as any;
  const given = ref(props);
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(C, given.value) }) }), { attachTo: document.body, global: { components, stubs } });
  open.push(w);
  await flushPromises();
  return Object.assign(w, { give: (p: Record<string, unknown>) => ((given.value = { ...given.value, ...p }), flushPromises()) });
}
const button = (w: VueWrapper, text: string) => w.findAll("button").find((b) => b.text() === text)!;

beforeEach(() => {
  calls = [];
  answer = () => ({});
  readOrg = async () => ({ ...orgRow });
  rulesOnFile.value = null;
  promptMock.mockReset();
  Object.values(toast).forEach((f) => typeof f === "function" && (f as any).mockClear?.());
  Object.values(connections).forEach((f) => f.mockReset());
});
afterEach(() => open.splice(0).forEach((w) => w.unmount()));

describe("Public site", () => {
  it("keeps the page, and an unsaved address, while the domain is checked and reread", async () => {
    const w = await show(() => import("../../app/components/pages/SettingsDomainsPage.vue"));
    await button(w, "External site").trigger("click");
    await w.get("#ext-url").setValue("https://mine.test");
    const reread = held();
    readOrg = () => reread.promise;
    await button(w, "Verify domain").trigger("click");
    await flushPromises();
    expect(w.find(".spinner-ios").exists()).toBe(false);
    expect((w.get("#ext-url").element as HTMLInputElement).value).toBe("https://mine.test");
    reread.done({ ...orgRow, domain_verified: true });
    await flushPromises();
    expect((w.get("#ext-url").element as HTMLInputElement).value).toBe("https://mine.test");
    expect(w.text()).toContain("Re-check");
  });
});

describe("Features", () => {
  it("a switch still saving keeps what was pressed when the page hands down another's answer", async () => {
    const replies: Record<string, ReturnType<typeof held>> = { ideas: held(), polls: held() };
    answer = (c) => (c.method === "PATCH" ? replies[c.url.split("/").pop()!]!.promise : { modules: {}, locks: {} });
    const w = await show(() => import("../../app/components/Settings/ModulesForm.vue"), { organization: { id: "org1", modules: { ideas: true, polls: true } } });
    await w.get("#feature-ideas").trigger("click");
    await w.get("#feature-polls").trigger("click");
    replies.ideas!.done({ modules: { ideas: false, polls: true } });
    await flushPromises();
    await w.give({ organization: { id: "org1", modules: { ideas: false, polls: true } } });
    expect(w.get("#feature-polls").attributes("aria-checked")).toBe("false");
    replies.polls!.fail(refusal("No"));
    await flushPromises();
    expect(w.get("#feature-polls").attributes("aria-checked")).toBe("true");
  });
});

describe("Payment settings", () => {
  it("keeps the typed instructions when the late-fee rules arrive with the sheet open", async () => {
    const w = await show(() => import("../../app/components/Settings/PaymentSettingsForm.vue"), { organization: { id: "org1", payment_instructions: "" } });
    await w.get('[data-testid="payment-row-instructions"]').trigger("click");
    await w.get("#paymentInstructions").setValue("Checks to the office");
    rulesOnFile.value = { late_fee_enabled: true, late_fee_amount: 25 };
    await flushPromises();
    expect((w.get("#paymentInstructions").element as HTMLInputElement).value).toBe("Checks to the office");
  });
});

describe("Email sender", () => {
  const status = { orgName: "Acme", fromName: "Acme Board", fromEmail: "board@acme.test", domain: "acme.test", verified: true, dns: [] };
  const load = () => import("../../app/components/Settings/EmailSenderForm.vue");

  it("a cancelled name is not shown as saved, nor sent with the from address", async () => {
    answer = (c) => (c.method === "GET" ? status : {});
    const w = await show(load, { organization: { id: "org1", name: "Acme" } });
    await w.get('[data-testid="sender-row-name"]').trigger("click");
    await w.get("#from_name").setValue("Scrapped");
    await button(w, "Cancel").trigger("click");
    expect(w.get('[data-testid="sender-row-name"]').text()).toContain("Acme Board <");
    await w.get('[data-testid="sender-row-domain"]').trigger("click");
    await w.get("#from_local").setValue("office");
    await button(w, "Save").trigger("click");
    await flushPromises();
    expect(writes()[0]!.body).toMatchObject({ fromName: "Acme Board", fromEmail: "office@acme.test" });
  });

  it("a late read does not replace a name being typed", async () => {
    const read = held();
    answer = () => read.promise;
    const w = await show(load, { organization: { id: "org1", name: "Acme" } });
    await w.get('[data-testid="sender-row-name"]').trigger("click");
    await w.get("#from_name").setValue("The Board");
    read.done(status);
    await flushPromises();
    expect((w.get("#from_name").element as HTMLInputElement).value).toBe("The Board");
  });
});

describe("Who can use the assistant", () => {
  const view = () => ({ policy: { audiences: { assistant: ["board"], search: [], drafting: [] } as any, member_monthly_credits: null }, improveOptIn: false, counts: {}, people: [], walletCredits: 100 });
  const load = () => import("../../app/components/Settings/AiAccess.vue");
  const props = { orgId: "org1", modules: {}, locks: {} };
  const read = async () => {
    const { AI_SURFACES } = await import("#core/shared/ai/access");
    const v = view();
    v.policy.audiences = Object.fromEntries(AI_SURFACES.map((s) => [s, []]));
    return v;
  };

  it("a refused limit stays in the field, with its Save answering", async () => {
    const write = held();
    answer = (c) => (c.method === "GET" ? read() : write.promise);
    const w = await show(load, props);
    await w.get('[data-testid="ai-access-cap"] input').setValue("50");
    await w.get('[data-testid="ai-access-cap"]').trigger("submit");
    await flushPromises();
    expect(w.get('[data-testid="ai-access-cap"] button').text()).toBe("Saving…");
    write.fail(refusal("Not now"));
    await flushPromises();
    expect(toast.error).toHaveBeenCalledWith("Not now");
    expect((w.get('[data-testid="ai-access-cap"] input').element as HTMLInputElement).value).toBe("50");
  });

  it("a refusal does not flip back a choice still waiting its turn", async () => {
    const first = held();
    const second = held();
    const turns = [first, second];
    answer = (c) => (c.method === "GET" ? read() : turns.shift()!.promise);
    const w = await show(load, props);
    const chips = () => w.findAll("[data-surface] [data-group]");
    await chips()[0]!.trigger("click");
    await chips()[1]!.trigger("click");
    first.fail(refusal("No"));
    await flushPromises();
    expect(chips()[1]!.attributes("aria-pressed")).toBe("true");
    second.done({});
    await flushPromises();
  });
});

describe("Connections", () => {
  const door = { id: "c1", label: "Front door", category: "access_control", provider: "brivo", status: "active", last_ok_at: null, last_error: null, secret_hint: null };
  const load = () => import("../../app/components/pages/SettingsConnectionsPage.vue");
  beforeEach(() => connections.setup.mockResolvedValue({ connections: [door], addons: { access_control: true, cameras: false }, providers: [] }));

  it("a refused new name is told to the dialog, which keeps what was typed", async () => {
    connections.update.mockRejectedValue(refusal("That name is taken."));
    let told: unknown;
    promptMock.mockImplementation(async (o: any) => {
      await o.save?.("Lobby").catch((e: unknown) => (told = e));
      return o.save ? null : "Lobby";
    });
    const w = await show(load);
    await button(w, "Rename").trigger("click");
    await flushPromises();
    expect(connections.update).toHaveBeenCalledWith("c1", { label: "Lobby" });
    expect((told as Error)?.message).toBe("That name is taken.");
  });

  it("Pause is sent once, and its row says so", async () => {
    const write = held();
    connections.update.mockReturnValue(write.promise);
    const w = await show(load);
    await button(w, "Pause").trigger("click");
    await flushPromises();
    await button(w, "Pause").trigger("click");
    await flushPromises();
    expect(connections.update).toHaveBeenCalledTimes(1);
    expect(w.get('[data-more="c1"]').attributes("aria-busy")).toBe("true");
    write.done({ connection: { ...door, status: "paused" } });
    await flushPromises();
    expect(w.get('[data-more="c1"]').attributes("aria-busy")).toBeUndefined();
  });
});

describe("Payouts", () => {
  it("stays pressed until the browser has left for Stripe", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const was = window.location.href;
    answer = () => ({ url: "#stripe" });
    const w = await show(() => import("../../app/components/Settings/ConnectPayoutsCard.vue"), { organization: { id: "org1", stripe_connect_account_id: "acct_1" } });
    await button(w, "Set up payouts").trigger("click");
    await flushPromises();
    expect(window.location.href).not.toBe(was);
    const cta = w.findAll("button").at(-1)!;
    expect(cta.attributes("aria-busy")).toBe("true");
    await cta.trigger("click");
    expect(calls).toHaveLength(1);
    // Back: the browser shows this same page again.
    window.dispatchEvent(new Event("pageshow"));
    await flushPromises();
    expect(button(w, "Set up payouts").attributes("aria-busy")).toBeUndefined();
    vi.useRealTimers();
  });
});

describe("A support request, for the operator", () => {
  const request = { request: { id: "s1", subject: "Help", category: "bug", status: "open", priority: "normal", dateCreated: "2026-12-01T00:00:00Z" }, messages: [] };
  const load = () => import("../../app/pages/ops/support/[id].vue");

  it("shows the priority pressed while it saves, and sends it once", async () => {
    const write = held();
    answer = (c) => (c.method === "GET" ? request : write.promise);
    const w = await show(load);
    const other = () => w.findAll('[data-control="Priority"] button').find((b) => b.attributes("data-item") !== "normal")!;
    const picked = other().attributes("data-item");
    await other().trigger("click");
    await other().trigger("click");
    expect(writes()).toHaveLength(1);
    expect(w.get('[data-control="Priority"]').attributes("data-value")).toBe(picked);
    write.fail(refusal("No"));
    await flushPromises();
    expect(w.get('[data-control="Priority"]').attributes("data-value")).toBe("normal");
  });

  it("freezes the reply while it is sent, so nothing typed meanwhile is cleared with it", async () => {
    const write = held();
    answer = (c) => (c.method === "GET" ? request : write.promise);
    const w = await show(load);
    const box = () => w.get("form input");
    await box().setValue("On it");
    await w.get("form").trigger("submit");
    await flushPromises();
    expect(box().attributes("inert")).toBeDefined();
    write.done({});
    await flushPromises();
    expect(box().attributes("inert")).toBeUndefined();
    expect((box().element as HTMLInputElement).value).toBe("");
  });
});

describe("Pausing a member's posting", () => {
  it("keeps the form until the pause is read back, never a second live Pause posting", async () => {
    const reread = held();
    let reads = 0;
    const member = { member: { id: "m1", name: "Jo", status: "active" }, canRestrict: true, reason: null, open: null, rows: [] };
    answer = (c) => (c.method === "GET" ? (reads++ ? reread.promise : member) : { restriction: { until: "" } });
    const PauseForm = defineComponent({ props: ["save", "busy"], emits: ["submit"], setup: (p, { emit }) => () => h("button", { type: "button", "data-go": "", onClick: () => (p.save ? void p.save({}) : emit("submit", {})) }) });
    (components as any).RestrictionsPauseForm = PauseForm;
    const w = await show(() => import("../../app/components/Restrictions/PostingPause.vue"), { orgId: "org1", member: "m1" });
    await button(w, "Pause posting").trigger("click");
    await w.get("[data-go]").trigger("click");
    await flushPromises();
    expect(writes()).toHaveLength(1);
    expect(button(w, "Pause posting")).toBeUndefined();
    reread.done({ ...member, open: "r1", rows: [{ id: "r1", startsAt: null, until: "for good", memberNote: "", internalNote: null, imposedBy: null }] });
    await flushPromises();
    expect(w.text()).toContain("Posting paused for good");
  });
});
