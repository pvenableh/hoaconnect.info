/** Ways to pay settings pieces (docs/spec-payment-options.md §6.1): switches, problems, what may be edited, the preview. */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { defaultOptions } from "#core/shared/payments/options";

vi.stubGlobal("usePhoneLayout", () => ref(false));

const MethodCard = (await import("../../app/components/WaysToPay/MethodCard.vue")).default;
const PayToList = (await import("../../app/components/WaysToPay/PayToList.vue")).default;
const MemberPreview = (await import("../../app/components/WaysToPay/MemberPreview.vue")).default;
const Card = (await import("../../app/components/Payment/WaysToPayCard.vue")).default;
const { previewWays } = await import("../../app/components/WaysToPay/ways-settings");

const Button = defineComponent({ setup: (_, { slots }) => () => h("button", { type: "button" }, slots.default?.()) });
const Switch = defineComponent({
  props: ["modelValue", "disabled"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("button", { type: "button", role: "switch", disabled: p.disabled, onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const Row = defineComponent({ props: ["title", "meta"], setup: (p) => () => h("div", `${p.title} ${p.meta}`) });
const List = defineComponent({ setup: (_, { slots }) => () => h("ul", slots.default?.()) });
const global = { components: { AppButton: Button, AppSwitch: Switch, AppGroupedRow: Row, AppGroupedList: List, PaymentWaysToPayCard: Card, PaymentCopyButton: Button } };

const settings = (over: Record<string, any> = {}) => ({
  setup: "hoa_connect" as const,
  chosen: true,
  next: null,
  options: { ...defaultOptions(), methods: { ...defaultOptions().methods, zelle: true } },
  problems: {},
  live: ["zelle"],
  payTo: [{ id: "a", name: "Operating", is_default: true, status: "active", zelle_address: "dues@x.test" }],
  funds: [{ id: "op", name: "Operating", kind: "operating", payTo: null }],
  onlineReady: false,
  feePayer: "owner" as const,
  feeExamples: { billCents: 35000, bankCents: 300, cardCents: 0 },
  instructions: null,
  rules: {} as any,
  lateFeeProblem: null,
  access: { read: true, methods: true, admin: true, match: true },
  ...over,
});

describe("MethodCard", () => {
  it("shows the problem only when on, and toggles", async () => {
    const w = mount(MethodCard, { props: { name: "Zelle", sentence: "s", fee: "No fee", on: true, problem: "Add a Zelle address." }, global });
    expect(w.text()).toContain("Add a Zelle address. Members don't see this yet.");
    await w.find('[role="switch"]').trigger("click");
    expect(w.emitted("toggle")).toEqual([[false]]);
    await w.setProps({ on: false });
    expect(w.text()).not.toContain("Add a Zelle address.");
  });
});

describe("PayToList", () => {
  it("offers adding to admins only", () => {
    expect(mount(PayToList, { props: { settings: settings() }, global }).find('[data-testid="pay-to-add"]').exists()).toBe(true);
    const w = mount(PayToList, { props: { settings: settings({ access: { read: true, methods: true, admin: false, match: true } }) }, global });
    expect(w.find('[data-testid="pay-to-add"]').exists()).toBe(false);
    expect(w.text()).toContain("Only an admin");
  });

  it("with no account, asks for one unless another system takes the payments", () => {
    const text = (over: Record<string, any>) => mount(PayToList, { props: { settings: settings({ payTo: [], ...over }) }, global }).text();
    expect(text({})).toContain("Add where members send");
    expect(text({ setup: "other_system" })).toContain("nothing is needed here");
  });
});

describe("the member preview", () => {
  it("draws the real card on a sample bill, one block per account", () => {
    const s = settings({
      funds: [{ id: "op", name: "Operating", kind: "operating", payTo: null }, { id: "rf", name: "Roof", kind: "special_assessment", payTo: "b" }],
      payTo: [settings().payTo[0]!, { id: "b", name: "Roof", status: "active", zelle_address: "roof@x.test" }],
    });
    expect(previewWays(s as any, null).groups.map((g) => g.cents)).toEqual([35_000, 15_000]);
    const w = mount(MemberPreview, { props: { settings: s as any, instructions: null }, global: { ...global, stubs: {} } });
    expect(w.text()).toContain("dues@x.test");
    expect(w.text()).toContain("roof@x.test");
    expect(w.text()).toContain("Memo “Unit 4B”");
  });

  it("says when members would see nothing", () => {
    const s = settings({ options: { ...defaultOptions(), methods: { ...defaultOptions().methods, online: false } } });
    expect(mount(MemberPreview, { props: { settings: s as any, instructions: null }, global }).text()).toContain("Members see no way to pay yet");
  });
});
