/**
 * What the phone line's screen tests share (docs/spec-phone-line.md §14, §16
 * "PH.8"): a state builder, the stubbed routes (`usePhoneLine`), the App
 * primitives as plain elements, and a `show` that mounts a component with the
 * real phone line parts registered. Only the primitives are stubbed; the
 * phone line's own components are always the real ones.
 */
import { vi } from "vitest";
import { defineComponent, h, onBeforeUnmount, onMounted, ref, Suspense } from "vue";
import { mount } from "@vue/test-utils";
import AppButton from "../../app/components/App/Button.vue";
import PhoneLineCallDetail from "../../app/components/PhoneLine/CallDetail.vue";
import PhoneLineCalls from "../../app/components/PhoneLine/Calls.vue";
import PhoneLineChoiceSheet from "../../app/components/PhoneLine/ChoiceSheet.vue";
import PhoneLineGreeting from "../../app/components/PhoneLine/Greeting.vue";
import PhoneLineHeader from "../../app/components/PhoneLine/Header.vue";
import PhoneLineMenu from "../../app/components/PhoneLine/Menu.vue";
import PhoneLineNotices from "../../app/components/PhoneLine/Notices.vue";
import PhoneLineNumberSheet from "../../app/components/PhoneLine/NumberSheet.vue";
import PhoneLineStateCard from "../../app/components/PhoneLine/StateCard.vue";
import PhoneLineUsage from "../../app/components/PhoneLine/Usage.vue";
import PhoneLineVoice from "../../app/components/PhoneLine/Voice.vue";
import type { PhoneCall, PhoneEntry, PhoneState } from "../../core/shared/phone/types";

export { toast } from "./phone-line-toast";
import { toast } from "./phone-line-toast";

type Line = NonNullable<PhoneState["line"]>;
export const lineOf = (over: Partial<Line> = {}): Line => ({
  id: "l1",
  state: "active",
  number: "+15105550142",
  numberLabel: "(510) 555-0142",
  releaseOn: null,
  greeting: null,
  afterHours: null,
  defaults: { greeting: "Thank you for calling Elm Court.", afterHours: "We're closed right now." },
  quiet: { enabled: false, start: null, end: null, timeZone: "America/New_York" },
  showOnSite: false,
  voice: { choice: "standard", inUse: "standard", failed: [] },
  ...over,
});

export const entry = (over: Partial<PhoneEntry> & { id: string; key: number; label: string }): PhoneEntry => ({
  active: true,
  target: { kind: "voicemail" },
  reach: "voicemail",
  who: null,
  ...over,
});

export const stateOf = (over: Partial<PhoneState> = {}): PhoneState => ({
  configured: true,
  demo: false,
  addons: { phone_line: true, phone_voice: false },
  line: lineOf(),
  entries: [entry({ id: "e1", key: 1, label: "the board president", target: { kind: "board_seat", title: "president" }, reach: "ok", who: "Ana Ruiz" })],
  usage: { percent: 32, blocked: false, month: "2026-12" },
  ...over,
});

export const callOf = (over: Partial<PhoneCall> & { id: string }): PhoneCall => ({
  at: "2026-12-14T15:04:00Z",
  from: "(555) 010-0123",
  outcome: "missed",
  label: null,
  duration: null,
  voicemail: null,
  ...over,
});

export const refusal = (message: string, reason: string, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode, data: { statusCode, message, data: { reason } } });

/** The routes, each a mock the test fills. */
export const api = {
  state: vi.fn(),
  setAddon: vi.fn(),
  numbers: vi.fn(),
  buy: vi.fn(),
  patchLine: vi.fn(),
  release: vi.fn(),
  addEntry: vi.fn(),
  updateEntry: vi.fn(),
  removeEntry: vi.fn(),
  calls: vi.fn(),
  voicemails: vi.fn(),
  heard: vi.fn(),
  recordingUrl: vi.fn((id: string) => `/api/org/phone/calls/${id}/recording?orgId=org1`),
  preview: vi.fn(),
  renderVoice: vi.fn(),
};
export const confirmMock = vi.fn(async (_o?: unknown) => true);
export const promptMock = vi.fn();
export const listBoard = vi.fn(async () => [] as unknown[]);
export const listMembers = vi.fn(async () => [] as unknown[]);
export const route = { query: {} as Record<string, string> };

export function resetKit() {
  Object.values(api).forEach((f) => f.mockReset());
  api.recordingUrl.mockImplementation((id: string) => `/api/org/phone/calls/${id}/recording?orgId=org1`);
  api.calls.mockResolvedValue({ calls: [], more: false });
  api.voicemails.mockResolvedValue({ calls: [], more: false });
  confirmMock.mockReset();
  confirmMock.mockResolvedValue(true);
  promptMock.mockReset();
  listBoard.mockReset();
  listBoard.mockResolvedValue([]);
  listMembers.mockReset();
  listMembers.mockResolvedValue([]);
  Object.values(toast).forEach((f) => typeof f === "function" && (f as any).mockClear?.());
  route.query = {};
}

export function installGlobals() {
  vi.stubGlobal("onMounted", onMounted);
  vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
  vi.stubGlobal("usePhoneLine", () => api);
  vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock, prompt: promptMock, alert: async () => {} }));
  vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/elm${p === "/" ? "" : p}` }));
  vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1"), currentOrg: ref({ organization: { billing_cycle: "month" } }) }));
  vi.stubGlobal("useDirectusItems", (collection: string) => ({ list: collection === "hoa_board_members" ? listBoard : listMembers }));
  vi.stubGlobal("useHead", () => {});
  vi.stubGlobal("useRoute", () => route);
  vi.stubGlobal("definePageMeta", () => {});
}

export const pass = (tag = "div") =>
  defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, Object.values(slots).map((s) => s?.({}))) });

const Field = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h(attrs.rows ? "textarea" : "input", { ...attrs, value: p.modelValue ?? "", onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const AppSwitch = defineComponent({
  inheritAttrs: false,
  props: ["modelValue", "disabled"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("button", { ...attrs, type: "button", role: "switch", disabled: p.disabled || undefined, "aria-checked": String(!!p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const AppGroupedRow = defineComponent({
  inheritAttrs: false,
  props: ["title", "meta", "trailing", "button", "status", "statusLabel", "icon", "accent"],
  setup: (p, { slots, attrs }) => () =>
    h(p.button ? "button" : "div", { type: p.button ? "button" : undefined, "data-status": p.status, ...attrs }, [p.title, " ", p.meta, " ", p.trailing, slots.trailing?.()]),
});
const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("section", { class: "sheet", "data-title": p.title, "data-saving-scope": "" }, [slots.default?.(), slots.footer?.()]) : null),
});
const AppTabLine = defineComponent({
  props: ["items", "modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("div", { class: "tabs" }, (p.items as any[]).map((i) => h("button", { type: "button", "data-tab": i.value, onClick: () => emit("update:modelValue", i.value) }, i.label))),
});
const AppEmptyState = defineComponent({
  props: ["title", "description"],
  setup: (p, { slots }) => () => h("div", { class: "empty" }, [h("p", p.title), h("p", p.description), slots.actions?.()]),
});
const AppStatusDot = defineComponent({ inheritAttrs: false, props: ["label", "tone"], setup: (p, { attrs }) => () => h("span", { ...attrs, "data-tone": p.tone }, p.label) });
const AppPageHeader = defineComponent({ props: ["title"], setup: (p) => () => h("h1", p.title) });
const AppGroupedList = defineComponent({
  inheritAttrs: false,
  props: ["empty", "emptyTitle", "emptyDescription", "as"],
  setup: (p, { slots, attrs }) => () =>
    h(p.as ?? "div", attrs, p.empty ? [h("p", p.emptyTitle), h("p", p.emptyDescription)] : slots.default?.()),
});

export const components = {
  AppButton,
  AppInput: Field,
  AppTextarea: Field,
  AppSwitch,
  AppGroupedRow,
  AppGroupedList,
  AppBottomSheet,
  AppTabLine,
  AppEmptyState,
  AppPageHeader,
  AppStatusDot,
  PhoneLineCallDetail,
  PhoneLineCalls,
  PhoneLineChoiceSheet,
  PhoneLineGreeting,
  PhoneLineHeader,
  PhoneLineMenu,
  PhoneLineNotices,
  PhoneLineNumberSheet,
  PhoneLineStateCard,
  PhoneLineUsage,
  PhoneLineVoice,
  ...Object.fromEntries(
    ["PageContainer", "Skeleton", "Label", "Icon", "NuxtLink", "Select", "SelectValue", "SelectItem", "AppSelectTrigger", "AppSelectContent"].map((n) => [n, pass(n === "NuxtLink" ? "a" : "div")]),
  ),
};

/** Mount a component (an async setup is fine) with everything registered. */
export async function show(C: any, props: Record<string, unknown> = {}) {
  const { flushPromises } = await import("@vue/test-utils");
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(C, props) }) }), { attachTo: document.body, global: { components } });
  await flushPromises();
  return w;
}
