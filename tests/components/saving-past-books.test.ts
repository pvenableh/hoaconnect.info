/**
 * What Past Years did around a save (docs/spec-saving-state.md): an answer to
 * an owner and a reason to reopen a year were thrown away when refused; the
 * compare and opening-balance editors closed on the old figures before the
 * reread; and a rate could be saved twice. Each case fails on the code before
 * useSaving. The row editors are in past-books-worksheet.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, onMounted, resolveComponent } from "vue";
import AppButton from "~/components/App/Button.vue";
import { EmptyStandIn, StatusDotStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.stubGlobal("formatCalendarDay", (d: string | null) => d ?? "");
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p }));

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
  const promise = new Promise<T>((a) => (done = a));
  return { promise, done };
}
/** The app's prompt: with `save`, a refusal keeps the dialog and its text; without one it has already closed. */
let kept: string | null = null;
vi.stubGlobal("useConfirm", () => ({
  confirm: async () => true,
  alert: async () => {},
  prompt: async (o: { save?: (t: string) => Promise<unknown> }) => {
    const typed = "What I typed";
    if (!o.save) return typed;
    try {
      await o.save(typed);
      return typed;
    } catch {
      kept = typed;
      return null;
    }
  },
}));

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, Object.values(slots).map((s) => s?.({}))) });
const Field = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("input", { ...attrs, value: p.modelValue ?? "", onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const AppBottomSheet = defineComponent({ props: ["open"], setup: (p, { slots }) => () => (p.open ? h("section", { "data-saving-scope": "" }, [slots.default?.(), slots.footer?.()]) : null) });
const components = {
  AppButton, AppInput: Field, AppTextarea: Field, DateInput: Field, AppBottomSheet,
  AppEmptyState: EmptyStandIn,
  AppStatusDot: StatusDotStandIn,
  ...Object.fromEntries(["Label", "Icon", "NuxtLink", "PastBooksAmount", "PaymentEarlierYear"].map((n) => [n, pass()])),
};
async function show(load: () => Promise<{ default: unknown }>, props: Record<string, unknown>) {
  const w = mount((await load()).default as any, { props, attachTo: document.body, global: { components } }) as VueWrapper;
  await flushPromises();
  return w;
}
const refuse = () => Promise.reject(Object.assign(new Error("No"), { data: { message: "No" } }));

beforeEach(() => {
  document.body.innerHTML = "";
  calls = [];
  kept = null;
  answer = () => ({});
});

describe("text typed into a dialog", () => {
  it("a refused answer to an owner is kept", async () => {
    const part = { year: 2025, source: "statements", shared: true, canShare: true, sharedThrough: null, stateWords: "Owners see all of 2025.", months: [], changed: [], units: [], loads: [], notes: [{ id: "n1", home: "Unit 4B", from: "Jane", note: "Wrong", state: "open", answer: null }] };
    answer = (c) => (c.method === "GET" ? part : refuse());
    const w = await show(() => import("../../app/components/PastBooks/Owners.vue"), { orgId: "org-1", year: 2025, readOnly: false });
    await w.get('[data-testid="answer-note"]').trigger("click");
    await flushPromises();
    expect(writes()[0]!.body).toMatchObject({ answer: "What I typed" });
    expect(kept).toBe("What I typed");
  });

  it("a refused reason to reopen a year is kept", async () => {
    answer = refuse;
    const w = await show(() => import("../../app/components/PastBooks/YearClose.vue"), { orgId: "org-1", year: 2025, closed: true, canClose: false, isAdmin: true, reread: async () => {} });
    await w.get('[data-testid="reopen-year"]').trigger("click");
    await flushPromises();
    expect(writes()[0]!.body).toMatchObject({ reason: "What I typed" });
    expect(kept).toBe("What I typed");
  });
});

it("the compare editor waits for the new figures before it closes", async () => {
  const reread = held();
  const report = { year: 2025, canEditRecords: true, closed: false, compare: null };
  const w = await show(() => import("../../app/components/PastBooks/Compare.vue"), { orgId: "org-1", report, units: [{ id: "u4b", label: "Unit 4B" }], years: [2025], phone: false, reread: () => reread.promise });
  await w.get('[data-testid="compare-start"]').trigger("click");
  await w.get("#py-old").setValue("4B,480");
  await w.get('[data-testid="compare-save"]').trigger("click");
  await flushPromises();
  expect(writes()).toHaveLength(1);
  expect(w.get('[data-testid="compare-save"]').text()).toBe("Saving…");
  reread.done(undefined);
  await flushPromises();
  expect(w.find('[data-testid="compare-editor"]').exists()).toBe(false);
});

it("a rate pressed twice is saved once", async () => {
  const sheet = { canEdit: true, startDate: "2027-01-01", closedThrough: null, rates: [], units: [], funds: [{ id: "op", name: "Operating", kind: "operating" }] };
  const write = held();
  answer = (c) => (c.method === "GET" ? sheet : write.promise);
  const w = await show(() => import("../../app/components/PastBooks/Rates.vue"), { orgId: "org-1", closed: false });
  await w.get('[data-testid="rate-add"]').trigger("click");
  await w.get("#pr-title").setValue("Dues");
  await w.get("#pr-amount").setValue("400");
  const save = w.get('[data-testid="rate-save"]').element as HTMLButtonElement;
  save.click();
  save.click();
  await w.get('[data-testid="rate-editor"]').trigger("submit");
  await flushPromises();
  expect(writes()).toHaveLength(1);
  write.done(sheet);
  await flushPromises();
});
