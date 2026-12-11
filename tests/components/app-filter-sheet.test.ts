/**
 * AppFilterSheet (docs/plan-ux-rollout.md W5.2): one Filter button saying how
 * many are set, the page's fields and a Sort in a medium sheet, each applied
 * filter a chip that removes it, Clear puts the sort back too.
 */
import { describe, it, expect, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";

const AppButton = defineComponent({
  inheritAttrs: false,
  setup(_, { slots, attrs }) {
    return () => h("button", { type: "button", ...attrs }, slots.default?.());
  },
});
const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const Icon = defineComponent({ setup: () => () => h("i") });
// The sheet as plain markup while open, with its footer.
const AppBottomSheet = defineComponent({
  props: { open: Boolean, title: String, detents: Array },
  setup: (props, { slots }) => () =>
    props.open
      ? h("div", { role: "dialog", "data-title": props.title, "data-detents": (props.detents as string[]).join(",") }, [
          slots.default?.(),
          slots.footer?.(),
        ])
      : null,
});
// Select as a native select, so the sort can be chosen.
const Select = defineComponent({
  props: { modelValue: String },
  emits: ["update:modelValue"],
  setup: (props, { slots, emit }) => () =>
    h(
      "select",
      { "data-testid": "sort", value: props.modelValue, onChange: (e: Event) => emit("update:modelValue", (e.target as HTMLSelectElement).value) },
      slots.default?.(),
    ),
});
const SelectItem = defineComponent({
  props: { value: String },
  setup: (props, { slots }) => () => h("option", { value: props.value }, slots.default?.()),
});

const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount();
});

const sortItems = [
  { value: "none", label: "Default order" },
  { value: "due:asc", label: "Due, ascending" },
];

async function sheet(props: Record<string, unknown> = {}) {
  const FilterSheet = (await import("~/components/App/FilterSheet.vue")).default;
  const w = mount(FilterSheet as any, {
    props: { chips: [], sortItems, ...props },
    slots: { default: `<label data-testid="page-field">Type</label>` },
    global: {
      components: { AppButton, AppBottomSheet, Icon, Label: pass, Select, SelectItem, AppSelectTrigger: pass, AppSelectContent: pass, SelectValue: pass },
    },
    attachTo: document.body,
  });
  wrappers.push(w);
  await flushPromises();
  return w;
}

describe("AppFilterSheet", () => {
  it("the Filter button says how many are set and opens a medium sheet with the page's fields and Sort", async () => {
    const w = await sheet({ chips: [{ key: "type", label: "Dues" }, { key: "__status", label: "Overdue" }] });
    const open = w.get("[data-testid=filter-sheet-open]");
    expect(open.text()).toContain("2");
    expect(open.attributes("aria-label")).toBe("Filter, 2 set");
    expect(w.find("[role=dialog]").exists()).toBe(false);
    await open.trigger("click");
    const dialog = w.get("[role=dialog]");
    expect(dialog.attributes("data-detents")).toBe("medium,large");
    expect(w.find("[data-testid=page-field]").exists()).toBe(true);
    expect(w.findAll("option").map((o) => o.text())).toEqual(["Default order", "Due, ascending"]);
    await w.get("[data-testid=filter-sheet-done]").trigger("click");
    expect(w.find("[role=dialog]").exists()).toBe(false);
  });

  it("each applied filter is a chip that removes it", async () => {
    const w = await sheet({ chips: [{ key: "type", label: "Dues" }] });
    const chip = w.get("[data-testid=filter-chip-type]");
    expect(chip.attributes("aria-label")).toBe("Remove filter: Dues");
    await chip.trigger("click");
    expect(w.emitted("remove")![0]).toEqual(["type"]);
  });

  it("with nothing set there are no chips and no Clear", async () => {
    const w = await sheet();
    expect(w.get("[data-testid=filter-sheet-open]").attributes("aria-label")).toBe("Filter");
    expect(w.find("[role=group]").exists()).toBe(false);
    await w.get("[data-testid=filter-sheet-open]").trigger("click");
    expect(w.find("[data-testid=filter-sheet-clear]").exists()).toBe(false);
  });

  it("sorts through v-model:sort; Clear clears the filters and puts the sort back", async () => {
    const w = await sheet({ chips: [{ key: "type", label: "Dues" }], sort: "none", "onUpdate:sort": (v: string) => w.setProps({ sort: v }) });
    await w.get("[data-testid=filter-sheet-open]").trigger("click");
    const select = w.get("[data-testid=sort]");
    (select.element as HTMLSelectElement).value = "due:asc";
    await select.trigger("change");
    expect(w.emitted("update:sort")!.at(-1)).toEqual(["due:asc"]);
    await w.get("[data-testid=filter-sheet-clear]").trigger("click");
    expect(w.emitted("clear")).toHaveLength(1);
    expect(w.emitted("update:sort")!.at(-1)).toEqual(["none"]);
  });
});
