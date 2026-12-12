/**
 * AppDeskOnly (docs/plan-ux-rollout.md 2.8, W12.2): the phone shell of a page
 * whose editor stays at the desk — the read-only slot, then one line naming the
 * desk job with Copy link, which copies the page (or `to`) and says so.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";

const success = vi.fn();
const plain = vi.fn();
vi.mock("vue-sonner", () => ({ toast: Object.assign((...a: unknown[]) => plain(...a), { success: (...a: unknown[]) => success(...a) }) }));

const { useDeskLink } = await import("../../core/app/composables/useDeskLink");
vi.stubGlobal("useDeskLink", useDeskLink);
const AppDeskOnly = (await import("../../app/components/App/DeskOnly.vue")).default;

const AppButton = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()),
});
const Icon = defineComponent({ setup: () => () => h("i") });
const global = { components: { AppButton, Icon } };

const writeText = vi.fn(async () => {});
beforeEach(() => {
  success.mockClear();
  plain.mockClear();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

describe("AppDeskOnly", () => {
  it("shows the slot, then the desk line with Copy link", () => {
    const w = mount(AppDeskOnly, {
      props: { label: "Edit this page on a computer" },
      slots: { default: () => h("p", { "data-testid": "view" }, "Preview") },
      global,
    });
    expect(w.find("[data-testid='view']").exists()).toBe(true);
    expect(w.text()).toContain("Edit this page on a computer");
    expect(w.find("[data-testid='desk-only-copy']").text()).toContain("Copy link");
  });

  it("copies the page being read and confirms", async () => {
    const w = mount(AppDeskOnly, { props: { hint: "Open it on a computer to edit the page." }, global });
    await w.find("[data-testid='desk-only-copy']").trigger("click");
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(window.location.href);
    expect(success).toHaveBeenCalledWith("Link copied", { description: "Open it on a computer to edit the page." });
  });

  it("copies `to` as an absolute link", async () => {
    const w = mount(AppDeskOnly, { props: { to: "/demo/admin/settings/site" }, global });
    await w.find("[data-testid='desk-only-copy']").trigger("click");
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/demo/admin/settings/site`);
  });

  it("shows the link to copy by hand when the clipboard refuses", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    const w = mount(AppDeskOnly, { props: { label: "Use the map on a computer" }, global });
    await w.find("[data-testid='desk-only-copy']").trigger("click");
    await flushPromises();
    expect(success).not.toHaveBeenCalled();
    expect(plain).toHaveBeenCalledWith("Use the map on a computer", { description: window.location.href });
  });
});
