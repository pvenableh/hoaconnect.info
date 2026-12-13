/**
 * Record a payment with interest (docs/spec-payments-desk.md §19.3, §19.9):
 * the interest to the day received is listed with the open charges, in the
 * community's apply order, before Record Payment, and what is listed is what
 * is sent. The routes are fakes.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, toRef } from "vue";
import RecordPaymentSheet from "../../app/components/Receivables/RecordPaymentSheet.vue";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.stubGlobal("toRef", toRef);
vi.stubGlobal("useReceivablesPeople", () => ({ households: { value: [] }, units: { value: [] } }));

const charge = (over: Record<string, unknown>) => ({
  status: "active", amount: 0, amountPaid: 0, memberId: "m1", memberName: "Jane", unitId: null, unitNumber: null, fundId: "op", fundName: "Operating", ...over,
});
const posted: any[] = [];
const asked: any[] = [];
vi.stubGlobal("$fetch", async (url: string, o: any = {}) => {
  if (url === "/api/org/receivables/open") {
    return {
      memberId: "m1", unit: null, members: [{ id: "m1", name: "Jane" }], homes: [], credit: [], creditCents: 0, applyOrder: "interest_first",
      charges: [
        charge({ id: "dues", title: "December dues", requestType: "monthly_dues", remainingCents: 40000, dueDate: "2026-11-01" }),
        charge({ id: "fee", title: "Late fee", requestType: "late_fee", remainingCents: 2500, dueDate: "2026-11-16" }),
      ],
    };
  }
  if (url === "/api/org/receivables/interest") {
    asked.push(o.query);
    return { charges: [charge({ id: "interest:dues:to:2026-12-01", title: "Interest on December dues, Nov 2–Dec 1", requestType: "interest", remainingCents: 658, dueDate: o.query.on })] };
  }
  if (url === "/api/org/receivables/deposits") return { deposits: [] };
  posted.push(o.body);
  return { credit: 0 };
});

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const Field = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit, attrs }) => () => h("input", { ...attrs, value: p.modelValue ?? "", onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const components = {
  AppBottomSheet: defineComponent({ props: ["open"], setup: (p, { slots }) => () => (p.open ? h("section", slots.default?.()) : null) }),
  AppButton: defineComponent({ props: ["disabled"], setup: (p, { slots, attrs }) => () => h("button", { type: "button", ...attrs, disabled: p.disabled || undefined }, slots.default?.()) }),
  AppInput: Field, AppTextarea: Field, DateInput: Field, AppCombobox: Field, Label: pass("label"), Icon: pass("i"),
};

beforeEach(() => {
  posted.length = 0;
  asked.length = 0;
});

describe("Record a payment in a community that charges interest", () => {
  it("lists interest first, splits a partial payment in that order, and sends those lines", async () => {
    const w = mount(RecordPaymentSheet, { props: { open: true, orgId: "o", prefill: { memberId: "m1" } }, global: { components } });
    await flushPromises();
    expect(asked[0]).toMatchObject({ orgId: "o", memberId: "m1" });
    await w.find("#rp-amount").setValue("100");
    const rows = w.findAll('[data-testid="rp-lines"] li');
    expect(rows.map((r) => r.find("p").text())).toEqual(["Interest on December dues, Nov 2–Dec 1", "Late fee", "December dues"]);
    expect(rows.map((r) => (r.find("input").element as HTMLInputElement).value)).toEqual(["6.58", "25.00", "68.42"]);
    expect(w.find('[data-testid="rp-order"]').exists()).toBe(true);

    await w.find("form").trigger("submit");
    await flushPromises();
    expect(posted[0].lines).toEqual([
      { chargeId: "interest:dues:to:2026-12-01", amount: 6.58 },
      { chargeId: "fee", amount: 25 },
      { chargeId: "dues", amount: 68.42 },
    ]);
  });
});

describe("Assign a payment in a community that charges interest", () => {
  it("lists the interest to the day received first, and sends those lines", async () => {
    const prefill = { memberId: "m1", amount: 100, receivedOn: "2026-12-01", method: "check" as const, assign: { id: "t1" } };
    const w = mount(RecordPaymentSheet, { props: { open: true, orgId: "o", prefill }, global: { components } });
    await flushPromises();
    expect(asked.at(-1)).toMatchObject({ memberId: "m1", on: "2026-12-01" });
    const rows = w.findAll('[data-testid="rp-lines"] li');
    expect(rows.map((r) => r.find("p").text())).toEqual(["Interest on December dues, Nov 2–Dec 1", "Late fee", "December dues"]);
    expect(rows.map((r) => (r.find("input").element as HTMLInputElement).value)).toEqual(["6.58", "25.00", "68.42"]);

    await w.find("form").trigger("submit");
    await flushPromises();
    expect(posted[0].lines.map((l: any) => l.chargeId)).toEqual(["interest:dues:to:2026-12-01", "fee", "dues"]);
  });
});
