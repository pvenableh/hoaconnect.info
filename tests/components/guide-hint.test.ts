/** Hints: two at a time, gone for good (docs/spec-guides.md §3.2). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onBeforeUnmount, onMounted, ref, useId, watch, type Ref } from "vue";

const states = new Map<string, Ref<unknown>>();
const useState = <T>(key: string, init: () => T) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key) as Ref<T>;
};
const fetch = vi.fn(async (url: string, opts?: { method?: string }) => {
  if (opts?.method === "PATCH") return {};
  if (url === "/api/org/guides/context")
    return { on: true, setup: "hoa_connect", law: null, recorder: "app", quickbooksPush: false, community: "Palm", system: "x" };
  return { prefs: {} };
});
for (const [k, v] of Object.entries({ ref, computed, watch, onMounted, onBeforeUnmount, useId, useState })) vi.stubGlobal(k, v);
vi.stubGlobal("$fetch", fetch);
vi.stubGlobal("useRoleContext", () => ({ context: ref({ hats: { admin: true }, areas: {}, residency: "none" }) }));
vi.stubGlobal("useCapabilities", () => ({ capabilities: ref([]) }));

const { useGuides, useGuideHint } = await import("../../core/app/composables/useGuides");
vi.stubGlobal("useGuides", useGuides);
vi.stubGlobal("useGuideHint", useGuideHint);
vi.mock("@/components/ui/popover", () => ({ Popover: {}, PopoverTrigger: {} }));
const Hint = (await import("../../app/components/Guide/Hint.vue")).default;

const AppButton = defineComponent({ setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const Page = defineComponent({
  components: { GuideHint: Hint },
  template: `<div><GuideHint id="zelle-name" /><GuideHint id="zelle-qr" /><GuideHint id="pay-to-fund" /></div>`,
});
const global = { components: { AppButton, Icon: defineComponent({ setup: () => () => h("i") }) } };

beforeEach(() => {
  states.clear();
  states.set("selectedOrgId", ref("org"));
  fetch.mockClear();
});

describe("GuideHint", () => {
  it("shows two at most, and lets the next in when one is dismissed", async () => {
    const w = mount(Page, { global });
    await flushPromises();
    expect(w.findAll("[data-testid='guide-hint']")).toHaveLength(2);
    expect(w.text()).not.toContain("Only pick funds here");

    await w.find("[data-testid='guide-got-it']").trigger("click");
    await flushPromises();
    expect(fetch).toHaveBeenCalledWith("/api/user/app-prefs", { method: "PATCH", body: { guides: { off: ["zelle-name"] } } });
    expect(w.text()).not.toContain("Write the name your bank shows");
    expect(w.text()).toContain("Only pick funds here");
  });

  it("reads nothing more than the community's context while the flag is off", async () => {
    fetch.mockImplementation(async (url: string) =>
      url === "/api/org/guides/context" ? { on: false, setup: "hoa_connect", law: null, recorder: "app", quickbooksPush: false, community: "", system: "" } : { prefs: {} },
    );
    const w = mount(Page, { global });
    await flushPromises();
    expect(w.find("[data-testid='guide-hint']").exists()).toBe(false);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/org/guides/context"]);
    fetch.mockReset();
    fetch.mockImplementation(async (url: string, opts?: { method?: string }) => {
      if (opts?.method === "PATCH") return {};
      if (url === "/api/org/guides/context") return { on: true, setup: "hoa_connect", law: null, recorder: "app", quickbooksPush: false, community: "Palm", system: "x" };
      return { prefs: {} };
    });
  });

  it("draws nothing for a hint the person turned off", async () => {
    states.set("guideHintsOff", ref(["zelle-name", "zelle-qr", "pay-to-fund"]));
    const w = mount(Page, { global });
    await flushPromises();
    expect(w.find("[data-testid='guide-hint']").exists()).toBe(false);
  });
});
