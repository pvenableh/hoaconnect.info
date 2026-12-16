/**
 * What tripped up an admin in the signed-in site builder: a new section landed
 * under the Closing, typed items got no icon, the preview never showed the
 * section being edited, and a refresh threw the draft away without a word.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import { computed, defineComponent, h, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import AppButton from "~/components/App/Button.vue";
import AppInput from "~/components/App/Input.vue";
import AppSortable from "~/components/App/Sortable.vue";
import ItemList from "~/components/LandingBuilder/ItemList.vue";
import Rows from "~/components/LandingBuilder/Rows.vue";
import { useLandingBuilder } from "#core/app/composables/useLandingBuilder";
import { defaultLandingConfig, type LandingConfig, type LandingFeature } from "#core/shared/utils/landing";

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("nextTick", nextTick);

let w: VueWrapper<any> | undefined;
afterEach(() => {
  w?.unmount();
  w = undefined;
});

describe("where a new section goes", () => {
  const types = (l: LandingConfig) => l.blocks.map((b) => b.type);
  it("above the Closing when no place was chosen", () => {
    const landing = ref(defaultLandingConfig());
    expect(types(landing.value).at(-1)).toBe("contact");
    const id = useLandingBuilder(landing).addKind("highlights");
    expect(landing.value.blocks.at(-2)!.id).toBe(id);
    expect(types(landing.value).at(-1)).toBe("contact");
  });
  it("where the admin put it when they did, under the Closing included", () => {
    const landing = ref(defaultLandingConfig());
    const id = useLandingBuilder(landing).addKind("highlights", landing.value.blocks.length);
    expect(landing.value.blocks.at(-1)!.id).toBe(id);
  });
  it("at the end when there is no Closing", () => {
    const landing = ref(defaultLandingConfig());
    landing.value.blocks = landing.value.blocks.filter((b) => b.type !== "contact");
    const id = useLandingBuilder(landing).addKind("highlights");
    expect(landing.value.blocks.at(-1)!.id).toBe(id);
  });
});

describe("the icon of a typed item", () => {
  const Icon = defineComponent({ props: ["name"], setup: () => () => h("i") });
  const Picker = defineComponent({
    props: ["modelValue"],
    emits: ["update:modelValue"],
    setup: (_, { emit }) => () => h("button", { "data-none": "", onClick: () => emit("update:modelValue", "") }),
  });
  const open = (items: LandingFeature[], icons = true) => {
    const model = ref(items);
    const Host = defineComponent(() => () => h(ItemList as any, { icons, modelValue: model.value, "onUpdate:modelValue": (v: LandingFeature[]) => (model.value = v) }));
    w = mount(Host, {
      attachTo: document.body,
      global: { components: { AppButton, AppInput, AppSortable, Icon, LandingBuilderIconPicker: Picker, LandingBuilderRows: Rows }, stubs: { DropdownMenu: true } },
    });
    return model;
  };
  const type = async (text: string) => {
    const input = w!.find("input");
    await input.trigger("focusin");
    await input.setValue(text);
    await input.trigger("focusout");
  };

  it("comes from its words when the admin leaves the row", async () => {
    const model = open([{ icon: "", text: "" }]);
    await type("Rooftop pool");
    expect(model.value[0]!.icon).toBe("lucide:waves");
  });
  it("stays off a row that was saved without one", async () => {
    const model = open([{ icon: "", text: "Rooftop pool" }]);
    await type("Rooftop pool and deck");
    expect(model.value[0]!.icon).toBe("");
  });
  it("stays off once the admin chose No icon", async () => {
    const model = open([{ icon: "", text: "" }]);
    await w!.find("input").trigger("focusin");
    await w!.find("[data-none]").trigger("click");
    await w!.find("input").setValue("Rooftop pool");
    await w!.find("input").trigger("focusout");
    expect(model.value[0]!.icon).toBe("");
  });
  it("is not given to a list that shows none", async () => {
    const model = open([{ text: "" }], false);
    await type("Rooftop pool");
    expect(model.value[0]!.icon).toBeFalsy();
  });
});

describe("leaving with unsaved changes", () => {
  it("asks on refresh or close only while something is unsaved", async () => {
    const { useLeaveWarning } = await import("#core/app/composables/useUnsavedWork");
    const n = ref(0);
    w = mount(defineComponent(() => { useLeaveWarning(computed(() => n.value > 0)); return () => h("p"); }));
    const leave = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(leave()).toBe(false);
    n.value = 1;
    expect(leave()).toBe(true);
    w.unmount();
    w = undefined;
    expect(leave()).toBe(false);
  });
});

describe("the preview", () => {
  const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");
  it("scrolls itself, never the builder around it", () => {
    expect(read("app/pages/[slug]/admin/site-preview.vue")).not.toMatch(/\.scrollIntoView\(/);
  });
  it("stands still, so a section added later is drawn at once", () => {
    const page = read("app/components/Org/PublicLanding.vue");
    expect(page).toMatch(/'landing-still': preview/);
    expect(page.indexOf("if (props.preview) return;")).toBeLessThan(page.indexOf("gsap.context("));
    expect(read("core/app/assets/css/landing.css")).toMatch(/\.landing-still \.reveal\s*{\s*opacity: 1;/);
  });
  it("finds every built-in section by a fixed id", () => {
    const ids = { About: "about", Amenities: "amenities", Listings: "listings", Board: "board", Contact: "contact", Location: "location", Gallery: "gallery" };
    for (const [file, id] of Object.entries(ids)) expect(read(`app/components/Org/Landing/Landing${file}.vue`)).toContain(`id="${id}"`);
    expect(read("app/components/Org/Landing/LandingFAQ.vue")).toMatch(/id="faq"|"faq"/);
  });
});
