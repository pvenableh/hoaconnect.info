/**
 * Organization › Payment settings in the settings shape (docs/plan-ux-rollout.md
 * W12.1, 2.9 Settings): grouped rows, each opening its sheet. Since package 4.1
 * the late-fee sheet saves through the collection-rules route, and the other
 * sheets write only the fields an admin may still write.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, reactive, ref, watch } from "vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("reactive", reactive);
vi.mock("vue-sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const update = vi.fn(async (_id: string, patch: Record<string, unknown>) => patch);
vi.stubGlobal("useDirectusItems", () => ({ update }));
const rules = vi.fn(async (_url: string, opts: { body: Record<string, unknown> }) => opts.body);
vi.stubGlobal("$fetch", rules);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useUnsavedWork", () => ({ guardUnsaved: () => {} }));

const { default: PaymentSettingsForm } = await import("../../app/components/Settings/PaymentSettingsForm.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const Row = defineComponent({
  inheritAttrs: false,
  props: ["title", "meta", "to", "button", "icon"],
  setup: (p, { attrs }) => () =>
    p.to
      ? h("a", { href: p.to, "data-testid": attrs["data-testid"] }, [p.title, " ", p.meta])
      : h("button", { type: "button", ...attrs }, [h("span", { class: "title" }, p.title), h("span", { class: "meta" }, p.meta)]),
});
const Sheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-sheet": p.title }, [slots.default?.(), slots.footer?.()]) : null),
});
const Field = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h("input", { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const Area = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h("textarea", { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLTextAreaElement).value) }),
});
const Switch = defineComponent({
  inheritAttrs: false,
  props: { modelValue: Boolean },
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h("button", { type: "button", role: "switch", "data-testid": attrs["data-testid"], "aria-checked": String(p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const Button = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const stubs = {
  SettingsConnectPayoutsCard: pass("section"),
  AppGroupedList: pass("ul"),
  AppGroupedRow: Row,
  AppBottomSheet: Sheet,
  AppInput: Field,
  AppTextarea: Area,
  AppSwitch: Switch,
  AppButton: Button,
  Label: pass("label"),
  Icon: pass("i"),
};

const ORG = {
  id: "o1",
  payment_instructions: "Checks to the office",
  late_fee_enabled: true,
  late_fee_amount: 25,
  late_fee_kind: "flat",
  late_fee_repeat: "once",
  late_fee_cap: null,
  payment_grace_period_days: 15,
  convenience_fee_payer: "owner",
};
/** What the instructions and fee sheets write. */
const payload = (over: Record<string, unknown> = {}) => ({
  payment_instructions: "Checks to the office",
  convenience_fee_payer: "owner",
  ...over,
});
/** What the late-fee sheet sends the route. */
const lateRules = (over: Record<string, unknown> = {}) => ({
  orgId: "o1",
  late_fee_enabled: true,
  late_fee_amount: 25,
  late_fee_kind: "flat",
  late_fee_repeat: "once",
  late_fee_cap: null,
  payment_grace_period_days: 15,
  returned_payment_fee: null,
  ...over,
});
const patched = (body: unknown) => ["/api/org/money/collection-rules", { method: "PATCH", body }] as const;

const mountForm = (org: Record<string, unknown> = ORG) =>
  mount(PaymentSettingsForm, { props: { organization: { ...org } as any }, global: { stubs } });
const save = async (w: ReturnType<typeof mountForm>) => {
  await w.find("form").trigger("submit");
  await flushPromises();
};

beforeEach(() => {
  update.mockClear();
  rules.mockClear();
});

describe("Payment settings in the settings shape", () => {
  it("shows the groups as rows with what is on file, and no card or page-wide Save", () => {
    const w = mountForm();
    expect(w.find("[data-testid=payment-row-instructions]").text()).toContain("Checks to the office");
    expect(w.find("[data-testid=payment-row-fee]").text()).toContain("The owner pays");
    expect(w.find("[data-testid=payment-row-late]").text()).toContain("A $25 fee is added 15 days after the due date, once.");
    expect(w.find("[data-testid=payment-settings-funds-link]").attributes("href")).toBe("/demo/admin/settings/funds");
    expect(w.text()).not.toContain("Save Payment Settings");
    expect(w.find("[data-sheet]").exists()).toBe(false);
  });

  it("hides the fee row until the instance has the fee field", () => {
    const { convenience_fee_payer: _, ...noFee } = ORG;
    expect(mountForm(noFee).find("[data-testid=payment-row-fee]").exists()).toBe(false);
  });

  it("Payment instructions opens its sheet and saves its fields", async () => {
    const w = mountForm();
    await w.find("[data-testid=payment-row-instructions]").trigger("click");
    expect(w.find("[data-sheet='Payment instructions']").exists()).toBe(true);
    await w.find("#paymentInstructions").setValue("Pay at the office");
    await save(w);
    expect(update).toHaveBeenCalledWith("o1", payload({ payment_instructions: "Pay at the office" }));
    expect(w.emitted("updated")).toHaveLength(1);
  });

  it("Processing fee opens its sheet and saves its fields", async () => {
    const w = mountForm();
    await w.find("[data-testid=payment-row-fee]").trigger("click");
    expect(w.find("[data-testid=payment-settings-fee-payer]").exists()).toBe(true);
    await w.find("input[value=community]").setValue(true);
    await save(w);
    expect(update).toHaveBeenCalledWith("o1", payload({ convenience_fee_payer: "community" }));
  });

  it("Late fees open their sheet, switch inside it, and save through the collection-rules route", async () => {
    const w = mountForm();
    await w.find("[data-testid=payment-row-late]").trigger("click");
    expect(w.find("[data-sheet='Late fees']").exists()).toBe(true);
    await w.find("#lateFeeCap").setValue("100");
    await w.find("#lateFeeRepeat").setValue("monthly");
    expect(w.find("[data-testid=late-fee-sentence]").text()).toContain("up to $100");
    await save(w);
    expect(rules).toHaveBeenCalledWith(...patched(lateRules({ late_fee_repeat: "monthly", late_fee_cap: 100 })));
    expect(update).not.toHaveBeenCalled();

    rules.mockClear();
    await w.find("[data-testid=payment-row-late]").trigger("click");
    await w.find("[data-testid=late-fee-switch]").trigger("click");
    expect(w.find("#lateFeeAmount").exists()).toBe(false);
    await save(w);
    expect(rules.mock.calls[0]![1].body).toMatchObject({ late_fee_enabled: false });
  });

  it("a cancelled edit does not ride along with another group's save", async () => {
    const w = mountForm();
    await w.find("[data-testid=payment-row-instructions]").trigger("click");
    await w.find("#paymentInstructions").setValue("Discard me");
    await w.findAll("button").find((b) => b.text() === "Cancel")!.trigger("click");
    await w.find("[data-testid=payment-row-fee]").trigger("click");
    await w.find("input[value=community]").setValue(true);
    await save(w);
    expect(update).toHaveBeenCalledWith("o1", payload({ convenience_fee_payer: "community" }));
  });

  it("saves nothing when the sheet holds no change", async () => {
    const w = mountForm();
    await w.find("[data-testid=payment-row-late]").trigger("click");
    expect(w.find("[data-testid=payment-settings-save]").attributes("disabled")).toBeDefined();
    await save(w);
    expect(update).not.toHaveBeenCalled();
  });
});
