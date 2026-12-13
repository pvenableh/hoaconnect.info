/**
 * Use Florida's Rules (docs/spec-payments-desk.md §19.6, §19.7): the values in
 * words, the two answers only the declaration gives, and the PATCH it sends.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref, watch } from "vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.mock("vue-sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const patch = vi.fn(async (_url: string, o: any) => ({ ...o.body }));
vi.stubGlobal("$fetch", patch);

const { default: Sheet } = await import("../../app/components/Payment/CollectionRulesPresetSheet.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const components = {
  AppBottomSheet: defineComponent({ props: ["open", "title"], setup: (p, { slots }) => () => (p.open ? h("section", [slots.default?.(), slots.footer?.()]) : null) }),
  AppButton: defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) }),
  AppInput: defineComponent({
    props: ["modelValue"],
    emits: ["update:modelValue"],
    setup: (p, { emit, attrs }) => () => h("input", { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
  }),
  Label: pass("label"),
};
const mountSheet = (org: Record<string, unknown> = { id: "o1", late_fee_enabled: false }) =>
  mount(Sheet, { props: { open: true, organization: org as any }, global: { components } });
const apply = async (w: ReturnType<typeof mountSheet>) => {
  await w.find("form").trigger("submit");
  await flushPromises();
};

beforeEach(() => {
  patch.mockClear();
});

describe("Florida's rules", () => {
  it("says what it sets and the check-your-declaration line, and sends the preset with the answers", async () => {
    const w = mountSheet();
    expect(w.find("[data-testid=florida-values]").text()).toContain("greater of $25 or 5%");
    expect(w.text()).toContain("18% a year");
    expect(w.text()).toContain("Check your declaration");
    await w.find("input[value=fl_hoa]").setValue(true);
    await w.find("[data-testid=florida-late-fee]").setValue(true);
    await apply(w);
    expect(patch).toHaveBeenCalledWith("/api/org/money/collection-rules", { method: "PATCH", body: { orgId: "o1", preset: "fl_hoa", late_fee_enabled: true } });
    expect(w.emitted("applied")).toHaveLength(1);
  });

  it("a declaration's own rate replaces 18%, and more than 18% is not sent", async () => {
    const w = mountSheet();
    await w.find("[data-testid=florida-own-rate]").setValue(true);
    expect(w.find("[data-testid=florida-apply]").attributes("disabled")).toBeDefined();
    await w.find("#florida-rate").setValue("20");
    await apply(w);
    expect(patch).not.toHaveBeenCalled();
    await w.find("#florida-rate").setValue("10");
    expect(w.text()).toContain("10% a year");
    await apply(w);
    expect(patch.mock.calls[0]![1].body).toMatchObject({ preset: "fl_condo", late_fee_enabled: false, interest_rate: 10 });
  });
});
