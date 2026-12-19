/**
 * Governing documents and rules on a phone (docs/plan-ux-rollout.md W4.4): a
 * document's contents are a sheet below lg (one row per provision, indented by
 * depth; picking one closes the sheet and hands the id back to scroll to), and
 * the filters applied on a phone show as chips that each clear their filter.
 */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, resolveComponent } from "vue";
import AppGroupedList from "../../app/components/App/GroupedList.vue";
import AppGroupedRow from "../../app/components/App/GroupedRow.vue";
import GoverningContentsSheet from "../../app/components/Governing/ContentsSheet.vue";
import GoverningFilterChips from "../../app/components/Governing/FilterChips.vue";
import { EmptyStandIn } from "../helpers/stand-ins";

vi.stubGlobal("resolveComponent", resolveComponent);

const AppBottomSheet = defineComponent({
  props: ["open", "title", "recede"],
  setup: (p, { slots }) => () => (p.open ? h("div", { class: "sheet", "data-recede": String(p.recede) }, slots.default?.()) : null),
});
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const Icon = defineComponent({ setup: () => () => h("i") });
const AppEmptyState = EmptyStandIn;
const global = { components: { AppBottomSheet, AppGroupedList, AppGroupedRow, AppButton, Icon, AppEmptyState } };

const provisions = [
  { id: "a", citation: "Art. I", heading: "Definitions" },
  { id: "b", citation: "1.1", heading: "Lot" },
  { id: "c", citation: null, original_label: "(a)", heading: null },
];
const depths = new Map([["a", 0], ["b", 1], ["c", 2]]);

describe("GoverningContentsSheet", () => {
  it("lists each provision as a button row, indented by depth, without receding the page", () => {
    const w = mount(GoverningContentsSheet, { props: { open: true, provisions, depths }, global });
    expect(w.find(".sheet").attributes("data-recede")).toBe("false");
    const rows = w.findAll("button.grouped-row");
    expect(rows.map((r) => r.find(".type-card").text())).toEqual(["Art. I", "1.1", "(a)"]);
    expect(rows[0]!.attributes("style")).toBeUndefined();
    expect(rows[1]!.attributes("style")).toContain("0.875rem");
    expect(rows[2]!.attributes("style")).toContain("1.75rem");
  });

  it("closes and emits the provision picked", async () => {
    const w = mount(GoverningContentsSheet, { props: { open: true, provisions, depths, "onUpdate:open": (v: boolean) => w.setProps({ open: v }) }, global });
    await w.find('[data-provision="b"]').trigger("click");
    await nextTick();
    expect(w.emitted("pick")).toEqual([["b"]]);
    expect(w.find(".sheet").exists()).toBe(false);
  });
});

describe("GoverningFilterChips", () => {
  it("renders nothing with no filter applied", () => {
    const w = mount(GoverningFilterChips, { props: { chips: [] }, global });
    expect(w.find("[data-testid=filter-chips]").exists()).toBe(false);
  });

  it("names each chip for a screen reader and emits its key on tap", async () => {
    const w = mount(GoverningFilterChips, {
      props: { chips: [{ key: "kind", label: "By-laws" }, { key: "hasFlags", label: "Has statute notes" }] },
      global,
    });
    const chips = w.findAll("[data-chip]");
    expect(chips.map((c) => c.attributes("aria-label"))).toEqual(["Remove filter: By-laws", "Remove filter: Has statute notes"]);
    await chips[1]!.trigger("click");
    expect(w.emitted("remove")).toEqual([["hasFlags"]]);
  });
});
