/**
 * The landing builder's controls (docs/plan-public-site-match.md §4): the icon
 * picker never shows an admin an icon's code, and a list is typed, pasted and
 * cleared from the keyboard.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, inject, nextTick, onMounted, ref, useId } from "vue";
import AppButton from "~/components/App/Button.vue";
import AppInput from "~/components/App/Input.vue";
import AppSortable from "~/components/App/Sortable.vue";
import Panel from "~/components/LandingBuilder/IconPickerPanel.vue";
import ItemList from "~/components/LandingBuilder/ItemList.vue";
import LookSwatches from "~/components/LandingBuilder/LookSwatches.vue";
import AppTextarea from "~/components/App/Textarea.vue";
import Rows from "~/components/LandingBuilder/Rows.vue";
import ContentEditor from "~/components/LandingBuilder/ContentEditor.vue";
import FolderPicker from "~/components/LandingBuilder/FolderPicker.vue";
import ListingsEditor from "~/components/LandingBuilder/ListingsEditor.vue";
import Canvas from "~/components/LandingBuilder/Canvas.vue";
import { LandingBuilderKey, makeKindBlock } from "#core/app/composables/useLandingBuilder";
import { defaultLandingConfig } from "#core/shared/utils/landing";
import Sketch from "~/components/LandingBuilder/Sketch.vue";
import { LOOK_SWATCHES, SECTION_KINDS, SKETCHES } from "#core/shared/landing/sketches";

vi.stubGlobal("useId", useId); // Nuxt auto-imports
vi.stubGlobal("inject", inject);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("nextTick", nextTick);

const Icon = defineComponent({ props: ["name"], setup: (p) => () => h("i", { "data-icon": p.name }) });
const IconPicker = defineComponent({ props: ["modelValue", "text", "label"], setup: (p) => () => h("button", { "data-picker": p.text }) });
const global = {
  components: { AppButton, AppInput, AppSortable, Icon, LandingBuilderIconPicker: IconPicker, LandingBuilderSketch: Sketch, LandingBuilderRows: Rows, AppTextarea },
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
    for (const key of [...SECTION_KINDS.map((k) => k.kind), ...LOOK_SWATCHES.map((l) => l.sketch)]) expect(SKETCHES[key].length, key).toBeGreaterThan(1);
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

describe("a written section", () => {
  const stub = { template: "<div />" };
  const open = (block: any) =>
    (w = mount(ContentEditor as any, {
      props: { block },
      global: {
        components: { ...global.components, Label: { template: "<label><slot /></label>" } },
        stubs: { LandingBuilderKindGrid: stub, LandingBuilderLists: stub, LandingBuilderPhotos: stub, LandingBuilderRows: stub, PageBuilderLinksField: stub, AppSwitch: stub },
      },
    }));

  it("offers to turn typed bullets into a list, and puts them in lists, not features", async () => {
    const block = ref(makeKindBlock("story"));
    block.value.body = "We did a lot.\n• New roof\n• New lobby";
    open(block.value);
    await w!.find('[data-testid="turn-into-list"]').trigger("click");
    expect(block.value.body).toBe("We did a lot.");
    expect(block.value.lists).toEqual([{ look: "bullets", items: [{ text: "New roof" }, { text: "New lobby" }] }]);
    expect(block.value.features).toEqual([]);
    expect(w!.find('[data-testid="turn-into-list"]').exists()).toBe(false);
  });
  it("fills the empty list a kind came with, in that list's look", async () => {
    const block = ref(makeKindBlock("spaces"));
    block.value.body = "- Pool: heated\n- Gym";
    open(block.value);
    await w!.find('[data-testid="turn-into-list"]').trigger("click");
    expect(block.value.lists).toHaveLength(1);
    expect(block.value.lists![0]!.items.map((x) => x.title)).toEqual(["Pool", "Gym"]);
    expect(block.value.lists![0]!.items.map((x) => x.icon)).toEqual(["lucide:waves", "lucide:dumbbell"]);
  });
  it("keeps the overrides in a closed group, and asks no layout question outside it", () => {
    open(ref(makeKindBlock("checklist")).value);
    expect(w!.find("details").attributes("open")).toBeUndefined();
    expect(w!.findAll("select").every((s) => !!s.element.closest("details"))).toBe(true);
    expect(w!.text()).not.toMatch(/eyebrow|tagline|lucide|full width/i);
  });
});

describe("listings", () => {
  const landing = ref(defaultLandingConfig());
  const open = () => {
    landing.value = defaultLandingConfig();
    w = mount(ListingsEditor as any, {
      props: { block: { id: "b_listings", type: "listings", enabled: true } },
      global: { ...global, stubs: { ...global.stubs, LandingBuilderHeadFields: true, LandingBuilderImageField: true, Label: true }, provide: { [LandingBuilderKey as symbol]: { landing } } },
    });
    return w.find("input");
  };
  const paste = async (el: Element, text: string) => {
    const e = new Event("paste", { bubbles: true, cancelable: true }) as any;
    e.clipboardData = { getData: () => text };
    el.dispatchEvent(e);
    await flushPromises();
  };
  it("a pasted link becomes a named card", async () => {
    await paste(open().element, "https://www.zillow.com/b/x");
    expect(landing.value.listings).toMatchObject([{ title: "Zillow", icon: "lucide:house", type: "sale", url: "https://www.zillow.com/b/x" }]);
  });
  it("says plainly when it isn't a link", async () => {
    const box = open();
    await box.setValue("our listings");
    await box.trigger("keydown", { key: "Enter" });
    expect(w!.find('[role="alert"]').text()).toContain("isn't a web address");
    expect(landing.value.listings).toEqual([]);
  });
});

describe("the canvas", () => {
  it("adds before any card, and joins a written section to the one above", async () => {
    const blocks = ref([makeKindBlock("story"), makeKindBlock("numbers"), { id: "b_faq", type: "faq", enabled: true }]);
    w = mount(Canvas as any, { props: { blocks: blocks.value }, global: { ...global, stubs: { LandingBuilderBlockCard: true } } });
    await nextTick();
    const add = w.findAll('[data-testid="insert-section"]');
    expect(add).toHaveLength(3);
    await add[1]!.trigger("click");
    expect(w.emitted("insert")).toEqual([[1]]);
    const join = w.findAll('[data-testid="join-sections"]');
    expect(join).toHaveLength(1); // not the first card, not the built-in
    await join[0]!.trigger("click");
    expect((blocks.value[1] as any).continues).toBe(true);
  });

  it("moves a card with the arrow keys on its handle, past a joined run in one step", async () => {
    const [a, b, c] = [makeKindBlock("story"), makeKindBlock("photos"), makeKindBlock("numbers")] as any[];
    b.continues = true;
    const Card = { props: ["block"], template: '<span class="drag-handle" tabindex="0" :data-id="block.id" />' };
    w = mount(Canvas as any, { props: { blocks: [a, b, c] }, global: { ...global, stubs: { LandingBuilderBlockCard: Card } }, attachTo: document.body });
    await nextTick();
    const press = (id: string, key: string) => w!.find(`[data-id="${id}"]`).trigger("keydown", { key });
    const order = () => (w!.emitted("reorder")?.at(-1)?.[0] as any[]).map((x) => x.id);
    await press(c.id, "ArrowUp");
    expect(order()).toEqual([c.id, a.id, b.id]);
    expect(b.continues).toBe(true);
    await press(a.id, "ArrowUp"); // a brings b
    expect(order()).toEqual([a.id, b.id, c.id]);
    await flushPromises();
    expect((document.activeElement as HTMLElement).dataset.id).toBe(a.id);
    expect(w!.find('[aria-live]').text()).toContain("1 of 3");
    await press(a.id, "ArrowUp"); // already first
    expect(w!.emitted("reorder")).toHaveLength(2);
  });
});

describe("the folder chooser", () => {
  const ROOT = { id: "root-id", name: "Root 1033" };
  const IMAGES = { id: "images-id", name: "Images" };
  const listing = async ({ folderId }: { folderId?: string | null }) => {
    if (folderId === "gone-id") throw new Error("403");
    const inside = folderId === IMAGES.id;
    return { isRoot: !inside, breadcrumb: inside ? [ROOT, IMAGES] : [ROOT], folders: inside ? [] : [IMAGES, { id: "records-id", name: "Records" }, { id: "uploads-id", name: "Uploads" }], files: inside ? [{ id: "f", type: "image/jpeg" }, { id: "g", type: "application/pdf" }] : [] };
  };
  const open = async (modelValue: string | null, list: any = listing) => {
    vi.stubGlobal("useOrgStorage", () => ({ list }));
    w = mount(FolderPicker as any, { props: { modelValue }, global });
    await flushPromises();
    return w;
  };
  const button = (text: string) => w!.findAll("button").find((b) => b.text() === text)!;

  it("is browsed and chosen by name, and never offers the whole library", async () => {
    await open(null);
    expect(w!.find('[data-testid="use-folder"]').exists()).toBe(false);
    expect(w!.text()).not.toMatch(/Records|Uploads/);
    await button("Images").trigger("click");
    await flushPromises();
    expect(w!.text()).toContain("1 photo here");
    await button("Use Images").trigger("click");
    expect(w!.emitted("update:modelValue")).toEqual([[IMAGES.id]]);
    expect(w!.text()).not.toMatch(/-id|Root 1033/);
  });
  it("names a stored folder", async () => {
    await open(IMAGES.id);
    expect(w!.find('[data-testid="chosen-folder"]').text()).toBe("Images");
  });
  it("says when a stored folder is gone, and not when the files just can't be opened", async () => {
    await open("gone-id");
    expect(w!.text()).toContain("no longer there");
    expect(w!.text()).not.toContain("gone-id");
    w!.unmount();
    await open("gone-id", async () => { throw new Error("offline"); });
    expect(w!.text()).toContain("could not be opened");
    expect(w!.text()).not.toContain("no longer there");
  });
});
