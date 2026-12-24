/**
 * The treasurer's sheets (docs/spec-payments-desk.md §6.1-§6.4): Several Homes
 * on New charge, Add a Fine, Issue a Credit and Refund by line. The routes are
 * fakes; nothing is written from the component.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import ChargeForm from "../../app/components/Payment/ChargeForm.vue";
import FineSheet from "../../app/components/Payment/FineSheet.vue";
import CreditSheet from "../../app/components/Payment/CreditSheet.vue";
import RefundSheet from "../../app/components/Payment/RefundSheet.vue";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const confirm = vi.fn(async () => true);
vi.stubGlobal("useLockNotice", () => ({ value: "" }));
vi.stubGlobal("useConfirm", () => ({ confirm }));
vi.stubGlobal("useDirectusItems", () => ({ list: async () => [] }));
vi.stubGlobal("memberName", (m: any) => m?.first_name ?? "");

let refundable: any;
const posted: Array<{ url: string; body: any }> = [];
vi.stubGlobal("$fetch", async (url: string, o: any = {}) => {
  if (url === "/api/org/money/schedules/setup") {
    return { units: [{ id: "u1", label: "1", owners: [{ memberId: "m1", name: "Bob", primary: true }] }, { id: "u2", label: "2", owners: [{ memberId: "m2", name: "Ann", primary: true }] }] };
  }
  if (url === "/api/org/money/refunds" && !o.method) return refundable;
  posted.push({ url, body: o.body });
  if (url === "/api/org/money/charges/bulk" && o.body.preview) {
    return { count: 2, homes: 2, totalCents: 24000, fund: { id: "f", name: "Operating" }, skipped: ["3"], drafts: [{ unitId: "u1", memberId: "m1", cents: 12000, unit: "1", member: "Bob" }] };
  }
  return { created: 2 };
});

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const Field = defineComponent({
  props: ["modelValue", "modelModifiers"],
  emits: ["update:modelValue"],
  setup: (p, { emit, attrs }) => () =>
    h("input", {
      ...attrs,
      value: p.modelValue ?? "",
      onInput: (e: Event) => {
        const v = (e.target as HTMLInputElement).value;
        emit("update:modelValue", p.modelModifiers?.number && v !== "" ? Number(v) : v);
      },
    }),
});
const global = {
  components: {
    AppBottomSheet: defineComponent({ props: ["open"], setup: (p, { slots }) => () => (p.open ? h("section", [slots.default?.(), slots.footer?.()]) : null) }),
    AppButton: defineComponent({ props: ["disabled"], setup: (p, { slots, attrs }) => () => h("button", { type: "button", ...attrs, disabled: p.disabled || undefined }, slots.default?.()) }),
    AppInput: Field,
    DateInput: Field,
    Label: pass("label"),
    AppSwitch: pass(),
    AppSegmentedControl: defineComponent({
      props: ["modelValue", "items"],
      emits: ["update:modelValue"],
      setup: (p, { emit }) => () => h("div", (p.items as any[]).map((i) => h("button", { type: "button", "data-who": i.value, onClick: () => emit("update:modelValue", i.value) }, i.label))),
    }),
    FundsFundSelect: pass(),
    Icon: pass("i"),
  },
};

beforeEach(() => {
  posted.length = 0;
  confirm.mockClear();
});

describe("New charge: Several Homes", () => {
  it("previews the drafts, then posts them with the same run key", async () => {
    const w = mount(ChargeForm, { props: { orgId: "o", members: [], canSeveral: true }, global });
    await w.find('[data-who="several"]').trigger("click");
    await flushPromises();
    await w.find('input[placeholder="e.g. October Dues"]').setValue("Roof");
    await w.find('input[placeholder="0.00"]').setValue("120");
    await w.find("form").trigger("submit");
    await flushPromises();
    expect(w.find('[data-testid="charge-preview-total"]').text()).toBe("2 charges · $240.00 · Operating");
    expect(w.text()).toContain("Left out, no owner: Unit 3.");
    expect(w.find('[data-testid="charge-several-submit"]').text()).toContain("Post 2 Charges");
    await w.find("form").trigger("submit");
    await flushPromises();
    expect(confirm).toHaveBeenCalled();
    expect(posted.map((p) => !!p.body.preview)).toEqual([true, false]);
    expect(posted[1]!.body.runKey).toBe(posted[0]!.body.runKey);
    expect(posted[1]!.body).toMatchObject({ units: "all", charge: { title: "Roof", amount: 120 } });
  });
});

describe("New charge: Collection costs", () => {
  const options = (w: any) => w.findAll("option").map((o: any) => o.text());

  it("is one household's type, titled by itself, and not offered for several homes", async () => {
    const w = mount(ChargeForm, { props: { orgId: "o", members: [], canOne: true, canSeveral: true }, global });
    expect(options(w)).toContain("Collection costs");
    const type = w.findAll("select").find((s) => s.text().includes("Collection costs"))!;
    const title = () => (w.find('input[placeholder="e.g. October Dues"]').element as HTMLInputElement).value;
    await type.setValue("collection_cost");
    expect(title()).toBe("Collection costs");
    expect(w.find('input[placeholder="Attorney\'s letter, Dec 3"]').exists()).toBe(true);
    await type.setValue("assessment");
    expect(title()).toBe("");

    await type.setValue("collection_cost");
    await w.find('[data-who="several"]').trigger("click");
    await flushPromises();
    expect(options(w)).not.toContain("Collection costs");
  });

  it("is the one thing the Treasurer may charge one household", async () => {
    const w = mount(ChargeForm, { props: { orgId: "o", members: [], canOne: false, canSeveral: true }, global });
    await flushPromises();
    expect(options(w)).not.toContain("Collection costs");
    await w.find('[data-who="one"]').trigger("click");
    await flushPromises();
    expect(options(w)).toContain("Collection costs");
    expect(options(w)).not.toContain("Assessment");
    expect((w.find('input[placeholder="e.g. October Dues"]').element as HTMLInputElement).value).toBe("Collection costs");
  });
});

describe("Add a Fine", () => {
  it("cannot be added without the notice tick", async () => {
    const w = mount(FineSheet, { props: { open: true, orgId: "o", requestId: "r", requestTitle: "Trash" }, global });
    await w.find("#fine-amount").setValue("75");
    expect(w.find('[data-testid="fine-submit"]').attributes("disabled")).toBeDefined();
    await w.find('[data-testid="fine-notice"]').setValue(true);
    await w.find("form").trigger("submit");
    await flushPromises();
    expect(posted[0]).toMatchObject({ url: "/api/org/money/fines", body: { requestId: "r", amount: 75, title: "Fine: Trash", noticeGiven: true } });
  });
});

describe("Issue a Credit", () => {
  it("asks the board with a reason", async () => {
    const w = mount(CreditSheet, { props: { open: true, orgId: "o", memberId: "m1" }, global });
    await w.find("#credit-amount").setValue("25");
    expect(w.find('[data-testid="credit-submit"]').attributes("disabled")).toBeDefined();
    await w.find("#credit-reason").setValue("Pool closed");
    await w.find("form").trigger("submit");
    await flushPromises();
    expect(posted[0]).toMatchObject({ url: "/api/org/money/credits", body: { memberId: "m1", amount: 25, reason: "Pool closed", applyNow: true } });
  });
});

describe("Refund", () => {
  const open = async (over: Record<string, unknown> = {}) => {
    refundable = {
      payment: { id: "t1", amountCents: 30900, date: "2026-12-01", memberName: "Bob", card: true },
      refusal: null,
      waiting: false,
      lines: [
        { chargeId: "c1", title: "Dues", fundName: "Operating", heldCents: 20000 },
        { chargeId: "c2", title: "Fine", fundName: "Operating", heldCents: 10000 },
      ],
      feeLeftCents: 900,
      stripeFeeCents: 900,
      ...over,
    };
    const w = mount(RefundSheet, { props: { open: true, orgId: "o", transactionId: "t1" }, global });
    await flushPromises();
    return w;
  };

  it("sends the ticked line with its share of the card fee", async () => {
    const w = await open();
    await w.findAll('[data-testid="refund-line"] input[type="checkbox"]')[1]!.setValue(true);
    expect(w.find('[data-testid="refund-total"]').text()).toContain("$103.00");
    await w.find('input[id*="reason"]').setValue("Charged twice");
    await w.find("form").trigger("submit");
    await flushPromises();
    expect(posted[0]).toMatchObject({ url: "/api/org/money/refunds", body: { transactionId: "t1", lines: [{ chargeId: "c2", cents: 10000 }], feeCents: 300, reason: "Charged twice" } });
  });

  it("asks nothing while a refund is waiting on the board", async () => {
    const w = await open({ waiting: true });
    expect(w.find('[data-testid="refund-blocked"]').text()).toBe("A refund of this payment is waiting on the board.");
    expect(w.find('[data-testid="refund-submit"]').attributes("disabled")).toBeDefined();
  });
});
