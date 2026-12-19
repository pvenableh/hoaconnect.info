/**
 * PaymentOpeningBalancesForm: one row per active home; the filled rows are
 * written as the pasted list's tab-separated text (home, fund, owed, fees,
 * note), a credit as a negative amount with no fees, and blank rows left out.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref, computed, watch } from "vue";
import { SegmentedStandIn, EmptyStandIn } from "../helpers/stand-ins";

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useDirectusItems", () => ({ list: async () => [{ id: "u2", unit_number: "202" }, { id: "u1", unit_number: "201" }] }));

const { default: Form } = await import("../../app/components/Payment/OpeningBalancesForm.vue");
const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const funds = [
  { id: "f2", name: "Reserve", kind: "reserve", status: "active", enteredCents: 0, openingNowCents: 0 },
  { id: "f1", name: "Operating", kind: "operating", status: "active", enteredCents: 0, openingNowCents: 0 },
];

async function mountForm() {
  const w = mount(Form, {
    props: { orgId: "o1", funds, text: "", lineHomes: [] },
    global: {
      stubs: { Select: pass, SelectValue: true, SelectItem: true, AppSelectTrigger: true, AppSelectContent: true, AppSegmentedControl: SegmentedStandIn, AppEmptyState: EmptyStandIn, AppButton: true, Icon: true, Label: pass, AppInput: true },
    },
  });
  await flushPromises();
  return w;
}

describe("PaymentOpeningBalancesForm", () => {
  it("lists each home in number order, Operating first, and writes only filled rows", async () => {
    const w = await mountForm();
    const vm = w.vm as unknown as { rows: Array<Record<string, string>> };
    expect(vm.rows.map((r) => [r.home, r.fund])).toEqual([["201", "Operating"], ["202", "Operating"]]);

    vm.rows[0]!.amount = "125.50";
    vm.rows[0]!.fees = "15";
    vm.rows[0]!.note = "missed\tQ4";
    vm.rows[1]!.kind = "credit";
    vm.rows[1]!.amount = "40";
    vm.rows[1]!.fees = "9";
    await flushPromises();

    const texts = w.emitted("update:text")!.map((e) => e[0]);
    expect(texts.at(-1)).toBe("201\tOperating\t125.50\t15\tmissed Q4\n202\tOperating\t-40\t\t");
    expect(w.emitted("update:lineHomes")!.at(-1)![0]).toEqual(["201", "202"]);
  });
});
