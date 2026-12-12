/**
 * Organization › SEO in the settings shape (docs/plan-ux-rollout.md W12.1, 2.9
 * Settings): Search results, the share image and the sitemap open their sheets;
 * the two indexing switches are inline and save as they flip. Every save writes
 * the same `seo` object the form always wrote.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref, watch } from "vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
const toastError = vi.fn();
vi.mock("vue-sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }));

const updateSettings = vi.fn(async (_id: string, patch: Record<string, unknown>) => ({ id: "s1", ...patch }));
vi.stubGlobal("useDirectusItems", () => ({ update: updateSettings }));
vi.stubGlobal("useDirectusFiles", () => ({ upload: vi.fn() }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directus: { url: "https://cms" }, appUrl: "https://app.example", mainDomain: "app.example" } }));

const { default: SeoSettingsForm } = await import("../../app/components/Settings/SeoSettingsForm.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const Row = defineComponent({
  inheritAttrs: false,
  props: ["title", "meta", "button", "icon"],
  setup: (p, { attrs }) => () => h("button", { type: "button", ...attrs }, [h("span", p.title), " ", h("span", p.meta)]),
});
const Sheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-sheet": p.title }, [slots.default?.(), slots.footer?.()]) : null),
});
const Input = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h("input", { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const Switch = defineComponent({
  inheritAttrs: false,
  props: { modelValue: Boolean, disabled: Boolean },
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h("button", { type: "button", role: "switch", "data-testid": attrs["data-testid"], "aria-checked": String(p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const Button = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const stubs = { AppGroupedList: pass("ul"), AppGroupedRow: Row, AppBottomSheet: Sheet, AppInput: Input, AppSwitch: Switch, AppButton: Button, Label: pass("label"), Icon: pass("i") };

const SEO = { title: "Elm Court", meta_description: "A quiet street", og_image: "f-og", sitemap: { change_frequency: "monthly", priority: "0.8" } };
/** The one `seo` object the form has always written. */
const seo = (over: Record<string, unknown> = {}) => ({
  seo: {
    title: "Elm Court",
    meta_description: "A quiet street",
    og_image: "f-og",
    no_index: undefined,
    no_follow: undefined,
    sitemap: { change_frequency: "monthly", priority: "0.8" },
    ...over,
  },
});

const mountForm = (settings: Record<string, unknown> | null = { id: "s1", seo: { ...SEO } }) =>
  mount(SeoSettingsForm, { props: { organization: { folder: "fold" }, settings: settings as any }, global: { stubs } });
const submit = async (w: ReturnType<typeof mountForm>) => {
  await w.find("form").trigger("submit");
  await flushPromises();
};

beforeEach(() => {
  updateSettings.mockClear();
  toastError.mockClear();
});

describe("SEO in the settings shape", () => {
  it("draws rows with what is on file, the switches inline, and no card or page-wide Save", () => {
    const w = mountForm();
    expect(w.find("[data-testid=seo-row-search]").text()).toContain("Elm Court");
    expect(w.find("[data-testid=seo-row-social]").text()).toContain("Set");
    expect(w.find("[data-testid=seo-row-sitemap]").text()).toContain("Monthly · priority 0.8");
    expect(w.find("[data-testid=seo-noindex-switch]").attributes("aria-checked")).toBe("false");
    expect(w.text()).not.toContain("Save SEO Settings");
    expect(w.find("[data-sheet]").exists()).toBe(false);
  });

  it("Search results opens its sheet and saves the same seo object as before", async () => {
    const w = mountForm();
    await w.find("[data-testid=seo-row-search]").trigger("click");
    expect(w.find("[data-sheet='Search results']").exists()).toBe(true);
    await w.find("#seoTitle").setValue("Elm Court HOA");
    await submit(w);
    expect(updateSettings).toHaveBeenCalledWith("s1", seo({ title: "Elm Court HOA" }));
    expect(w.find("[data-sheet]").exists()).toBe(false);
  });

  it("Social share image opens its sheet; removing the image saves without it", async () => {
    const w = mountForm();
    await w.find("[data-testid=seo-row-social]").trigger("click");
    expect(w.find("[data-sheet='Social share image']").exists()).toBe(true);
    await w.findAll("button").find((b) => b.text().includes("Remove Image"))!.trigger("click");
    await submit(w);
    expect(updateSettings).toHaveBeenCalledWith("s1", seo({ og_image: undefined }));
  });

  it("Sitemap opens its sheet and saves the same seo object as before", async () => {
    const w = mountForm();
    await w.find("[data-testid=seo-row-sitemap]").trigger("click");
    await w.find("#changeFrequency").setValue("daily");
    await submit(w);
    expect(updateSettings).toHaveBeenCalledWith("s1", seo({ sitemap: { change_frequency: "daily", priority: "0.8" } }));
  });

  it("the indexing switches save as they flip, and nothing else rides along", async () => {
    const w = mountForm();
    await w.find("[data-testid=seo-row-search]").trigger("click");
    await w.find("#seoTitle").setValue("Discard me");
    await w.findAll("button").find((b) => b.text() === "Cancel")!.trigger("click");
    await w.find("[data-testid=seo-noindex-switch]").trigger("click");
    await flushPromises();
    expect(updateSettings).toHaveBeenCalledWith("s1", seo({ no_index: true }));
    updateSettings.mockClear();
    await w.find("[data-testid=seo-nofollow-switch]").trigger("click");
    await flushPromises();
    expect(updateSettings).toHaveBeenCalledWith("s1", seo({ no_follow: true }));
  });

  it("with no settings row yet, a switch says to save branding first and writes nothing", async () => {
    const w = mountForm(null);
    await w.find("[data-testid=seo-noindex-switch]").trigger("click");
    await flushPromises();
    expect(updateSettings).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("Please save branding settings first");
    expect(w.find("[data-testid=seo-noindex-switch]").attributes("aria-checked")).toBe("false");
  });
});
