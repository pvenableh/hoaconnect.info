/**
 * The page-list sheet on the real AppBottomSheet (calm shell P4c): Escape
 * closes it and focus goes back to what opened it.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import BottomSheet from "../../app/components/App/BottomSheet.vue";
import PageListSheet from "../../app/components/App/PageListSheet.vue";

for (const [name, fn] of Object.entries({ computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch })) {
  vi.stubGlobal(name, fn);
}
vi.stubGlobal("useHaptic", () => ({ tap: vi.fn(), detentSnap: vi.fn() }));
vi.stubGlobal("useWidthClass", () => ({ isCompact: ref(true), pointer: ref("fine"), refresh: vi.fn() }));
vi.stubGlobal("useSlideOverFocusTrapSuspend", () => ({ suspend: () => () => {} }));
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn() }));

describe("AppPageListSheet focus", () => {
  it("returns focus to the opener after Escape", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const wrapper = mount(PageListSheet, {
      props: { open: false, title: "Homes", lists: [] },
      global: { stubs: { Icon: true }, components: { AppBottomSheet: BottomSheet } },
      attachTo: document.body,
    });
    vi.useFakeTimers();
    await wrapper.setProps({ open: true });
    await vi.runAllTimersAsync();
    expect(document.activeElement?.getAttribute("role")).toBe("dialog");
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flushPromises();
    expect(wrapper.emitted("update:open")).toEqual([[false]]);
    await wrapper.setProps({ open: false });
    await vi.runAllTimersAsync();
    expect(document.activeElement).toBe(opener);
    vi.useRealTimers();
    wrapper.unmount();
    opener.remove();
  });
});
