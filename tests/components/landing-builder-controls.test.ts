/**
 * The landing builder's controls (docs/plan-public-site-match.md §4): the icon
 * picker never shows an admin an icon's code, and a list is typed, pasted and
 * cleared from the keyboard.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref, useId } from "vue";
import AppButton from "~/components/App/Button.vue";
import AppInput from "~/components/App/Input.vue";
import AppSortable from "~/components/App/Sortable.vue";
import Panel from "~/components/LandingBuilder/IconPickerPanel.vue";
import ItemList from "~/components/LandingBuilder/ItemList.vue";
import LookSwatches from "~/components/LandingBuilder/LookSwatches.vue";
import Sketch from "~/components/LandingBuilder/Sketch.vue";
import { LIST_LOOKS, SECTION_KINDS, SKETCHES } from "#core/shared/landing/sketches";

vi.stubGlobal("useId", useId); // a Nuxt auto-import

const Icon = defineComponent({ props: ["name"], setup: (p) => () => h("i", { "data-icon": p.name }) });
const IconPicker = defineComponent({ props: ["modelValue", "text", "label"], setup: (p) => () => h("button", { "data-picker": p.text }) });
const global = {
  components: { AppButton, AppInput, AppSortable, Icon, LandingBuilderIconPicker: IconPicker, LandingBuilderSketch: Sketch },
  stubs: { DropdownMenu: true },
};

let w: VueWrapper<any> | undefined;
afterEach(() => {
  w?.unmount();
  w = undefined;
});

describe("the icon picker's panel", () => {
  const open = (props = {}) => (w = mount(Panel as any, { props, global, attachTo: document.body }));
  const labels = (el: VueWrapper<any>) => el.findAll("[data-icon-cell]").map((c) => c.attributes("aria-label"));

  it("suggests from the item's words first, and shows no icon codes", () => {
    open({ text: "Security cameras at the gate" });
    const first = w!.find('[role="group"]');
    expect(first.attributes("aria-label")).toBe("Suggested");
    expect(first.findAll("button").length).toBeLessThanOrEqual(3);
    expect(w!.text()).not.toContain("lucide");
    expect(labels(w!).join()).not.toMatch(/lucide|-2/);
  });

  it("searches in plain words and Enter takes the first match", async () => {
    open();
    await w!.find("input").setValue("pool");
    expect(labels(w!)[0]).toBe("Water");
    await w!.find("input").trigger("keydown", { key: "Enter" });
    expect(w!.emitted("pick")).toEqual([["lucide:waves"]]);
  });

  it("says so when nothing matches, and Enter then does nothing", async () => {
    open();
    await w!.find("input").setValue("zzxq");
    expect(w!.text()).toContain("Nothing for “zzxq”");
    await w!.find("input").trigger("keydown", { key: "Enter" });
    expect(w!.emitted("pick")).toBeUndefined();
  });

  it("is one Tab stop, moved by the arrows", async () => {
    open();
    const cells = w!.findAll("[data-icon-cell]");
    await w!.find("input").trigger("keydown", { key: "ArrowDown" });
    expect(document.activeElement).toBe(cells[0]!.element);
    await cells[0]!.trigger("keydown", { key: "ArrowRight" });
    expect(document.activeElement).toBe(cells[1]!.element);
    expect(w!.findAll('[data-icon-cell][tabindex="0"]')).toHaveLength(1);
    expect(cells[1]!.attributes("tabindex")).toBe("0");
  });

  it("marks the current icon and clears it", async () => {
    open({ modelValue: "lucide:dog" });
    expect(w!.find('[aria-pressed="true"]').attributes("aria-label")).toBe("Dogs");
    await w!.find('[data-testid="no-icon"]').trigger("click");
    expect(w!.emitted("pick")).toEqual([[""]]);
  });
});

describe("the item list", () => {
  type Item = { icon?: string; title?: string; text: string; wide?: boolean };
  const items = ref<Item[]>([]);
  async function list(start: Item[], props = {}) {
    items.value = start;
    const Host = defineComponent({
      setup: () => () => h(ItemList as any, { ...props, "modelValue": items.value, "onUpdate:modelValue": (v: Item[]) => (items.value = v) }),
    });
    w = mount(Host, { global, attachTo: document.body });
    await flushPromises();
  }
  const texts = () => items.value.map((x) => x.text);
  const paste = (el: Element, text: string) => {
    const e = new Event("paste", { bubbles: true, cancelable: true }) as any;
    e.clipboardData = { getData: () => text };
    el.dispatchEvent(e);
    return e as Event;
  };

  it("Enter adds the next item and moves there", async () => {
    await list([{ text: "Roof" }, { text: "Lobby" }]);
    await w!.findAll("input")[0]!.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(texts()).toEqual(["Roof", "", "Lobby"]);
    expect(document.activeElement).toBe(w!.findAll("input")[1]!.element);
  });

  it("pasting several lines makes one item per line, filling an empty row first", async () => {
    await list([{ text: "", icon: "lucide:sun" }, { text: "Last" }]);
    const e = paste(w!.find("input").element, "• Roof\n• Lobby\n\n• Gate");
    await flushPromises();
    expect(e.defaultPrevented).toBe(true);
    expect(texts()).toEqual(["Roof", "Lobby", "Gate", "Last"]);
    expect(items.value[0]!.icon).toBe("lucide:sun");
  });

  it("one pasted line pastes as usual", async () => {
    await list([{ text: "" }]);
    expect(paste(w!.find("input").element, "Roof").defaultPrevented).toBe(false);
    expect(texts()).toEqual([""]);
  });

  it("splits a title from its text when the look has titles", async () => {
    await list([{ title: "", text: "" }], { titles: true });
    paste(w!.find("input").element, "Pool: heated\nGym");
    await flushPromises();
    expect(items.value.map((x) => [x.title, x.text])).toEqual([["Pool", "heated"], ["Gym", ""]]);
  });

  it("Backspace in an empty item removes it, in a full one it does not", async () => {
    await list([{ text: "Roof" }, { text: "" }]);
    await w!.findAll("input")[0]!.trigger("keydown", { key: "Backspace" });
    expect(texts()).toEqual(["Roof", ""]);
    await w!.findAll("input")[1]!.trigger("keydown", { key: "Backspace" });
    expect(texts()).toEqual(["Roof"]);
  });

  it("Alt + arrow moves an item", async () => {
    await list([{ text: "Roof" }, { text: "Lobby" }]);
    await w!.findAll("input")[0]!.trigger("keydown", { key: "ArrowDown", altKey: true });
    await flushPromises();
    expect(texts()).toEqual(["Lobby", "Roof"]);
  });
});

describe("the drawings", () => {
  it("has one for every kind of section and list look", () => {
    for (const key of [...SECTION_KINDS.map((k) => k.kind), ...LIST_LOOKS.map((l) => l.sketch)]) expect(SKETCHES[key].length, key).toBeGreaterThan(1);
  });
  it("picks a look as one radio group", async () => {
    const change = vi.fn();
    w = mount(LookSwatches as any, { props: { "modelValue": "list", "onUpdate:modelValue": change }, global });
    await nextTick();
    const radios = w.findAll<HTMLInputElement>('input[type="radio"]');
    expect(radios).toHaveLength(5);
    expect(new Set(radios.map((r) => r.element.name)).size).toBe(1);
    expect(radios[0]!.element.checked).toBe(true);
    await radios[4]!.setValue();
    expect(change).toHaveBeenCalledWith("ruled");
  });
});
