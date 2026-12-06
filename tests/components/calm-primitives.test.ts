/**
 * AppTabLine arrow keys and AppSplitButton menu (calm shell P2a, spec §4).
 * Keys come from reka-ui Tabs; this test pins that the wrapper keeps them:
 * Left/Right move and select, Home/End jump, a disabled tab is skipped.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("nextTick", nextTick);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onUnmounted", onUnmounted);
const navigate = vi.fn();
vi.stubGlobal("navigateTo", navigate);
vi.stubGlobal("useSlidingThumb", () => ({
  trackEl: ref(null),
  setItemRef: () => () => {},
  thumbStyle: computed(() => ({})),
}));

vi.mock("@/components/ui/dropdown-menu", async () => {
  const { h, defineComponent } = await import("vue");
  const box = (tag: string) => defineComponent({ setup: (_, { slots }) => () => h(tag, slots.default?.()) });
  const Item = defineComponent({
    emits: ["select"],
    setup: (_, { slots, emit }) => () => h("button", { role: "menuitem", onClick: () => emit("select") }, slots.default?.()),
  });
  return { DropdownMenu: box("div"), DropdownMenuTrigger: box("div"), DropdownMenuItem: Item };
});

import TabLine from "../../app/components/App/TabLine.vue";
import SplitButton from "../../app/components/App/SplitButton.vue";

/** Focus a tab the way a user's Tab key does, then press a key on it. */
async function press(w: ReturnType<typeof mount>, testid: string, key: string) {
  const el = w.find(`[data-testid="${testid}"]`).element as HTMLElement;
  el.focus();
  el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  await flushPromises();
  el.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }));
  await flushPromises();
}

const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount());
  navigate.mockClear();
});

const items = [
  { value: "a", label: "A", count: 3 },
  { value: "b", label: "B", disabled: true },
  { value: "c", label: "C", to: "/c" },
];

function tabs(modelValue = "a") {
  const w = mount(TabLine, { props: { items, modelValue }, attachTo: document.body });
  wrappers.push(w);
  return w;
}

describe("AppTabLine", () => {
  it("renders a tablist with the active tab selected and a plain count", () => {
    const w = tabs();
    expect(w.find('[role="tablist"]').attributes("aria-label")).toBe("Views");
    expect(w.find('[data-testid="tab-a"]').attributes("aria-selected")).toBe("true");
    expect(w.find(".tab-line__count").text()).toBe("3");
  });

  it("ArrowRight selects the next enabled tab, skipping the disabled one, and navigates when it has `to`", async () => {
    const w = tabs();
    await press(w, "tab-a", "ArrowRight");
    expect(w.emitted("update:modelValue")?.[0]).toEqual(["c"]);
    expect(navigate).toHaveBeenCalledWith("/c");
  });

  it("ArrowLeft skips the disabled tab, and Home/End jump to the ends", async () => {
    const w = tabs("c");
    await press(w, "tab-c", "ArrowLeft");
    expect(w.emitted("update:modelValue")?.[0]).toEqual(["a"]);
    await w.setProps({ modelValue: "a" });
    await press(w, "tab-a", "End");
    expect(w.emitted("update:modelValue")?.[1]).toEqual(["c"]);
    await w.setProps({ modelValue: "c" });
    await press(w, "tab-c", "Home");
    expect(w.emitted("update:modelValue")?.[2]).toEqual(["a"]);
  });
});

const AppButtonStub = { template: '<button v-bind="$attrs"><slot /></button>' };
const split = [
  { label: "Add member", onSelect: vi.fn() },
  { label: "Invite", onSelect: vi.fn(), testid: "split-invite" },
];

function splitButton(props: Record<string, unknown> = { items: split }) {
  const w = mount(SplitButton, {
    props,
    attachTo: document.body,
    global: {
      stubs: { AppButton: AppButtonStub, Icon: true },
      components: {
        AppDropdownMenuContent: { template: '<div role="menu"><slot /></div>' },
      },
    },
  });
  wrappers.push(w);
  return w;
}

describe("AppSplitButton", () => {
  it("the main part runs the first item and emits select", async () => {
    const w = splitButton();
    await w.find(".split-button__main").trigger("click");
    expect(split[0].onSelect).toHaveBeenCalled();
    expect(w.emitted("select")?.[0]).toEqual([split[0]]);
  });

  it("menu items run their own action", async () => {
    const w = splitButton();
    await w.find('[data-testid="split-invite"]').trigger("click");
    expect(split[1].onSelect).toHaveBeenCalled();
    expect(split[0].onSelect).not.toHaveBeenCalled();
  });

  it("the chevron is labelled and present only when there are more items", () => {
    expect(splitButton().find('[aria-label="More options"]').exists()).toBe(true);
    expect(splitButton({ items: [split[0]] }).find('[aria-label="More options"]').exists()).toBe(false);
  });
});
