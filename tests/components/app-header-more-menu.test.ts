/**
 * AppHeaderMore's rows: one may be off, one may spend AI credits (and carries
 * the mark), and one may move the focus itself once the menu has closed
 * (Past Years' Open Questions focuses its heading).
 */
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: pass(),
  DropdownMenuTrigger: pass(),
  DropdownMenuItem: defineComponent({
    inheritAttrs: false,
    props: ["disabled"],
    emits: ["select"],
    setup: (p, { slots, attrs, emit }) => () => h("button", { type: "button", ...attrs, disabled: p.disabled, onClick: () => emit("select") }, slots.default?.()),
  }),
}));

const { default: HeaderMore } = await import("../../app/components/App/HeaderMore.vue");

const closed: Event[] = [];
const Content = defineComponent({
  emits: ["closeAutoFocus"],
  setup: (_, { slots, emit }) => () => h("div", [slots.default?.(), h("button", {
    "data-testid": "close",
    onClick: () => {
      const e = new Event("close", { cancelable: true });
      closed.push(e);
      emit("closeAutoFocus", e);
    },
  })]),
});
const open = (items: Array<Record<string, unknown>>) =>
  mount(HeaderMore, { props: { items: items as never, allWidths: true }, global: { components: { AppButton: pass("button"), AppDropdownMenuContent: Content, Icon: pass("i"), AiSpendMark: defineComponent({ setup: () => () => h("span", { "data-ai-mark": "spend" }) }) } } });

describe("AppHeaderMore rows", () => {
  it("marks the one that spends AI credits and turns off the one that cannot be pressed", () => {
    const w = open([{ label: "Review", testid: "review", spendsAi: true, disabled: true }, { label: "Helpers", testid: "helpers" }]);
    expect(w.get('[data-testid="review"]').find("[data-ai-mark]").exists()).toBe(true);
    expect(w.get('[data-testid="review"]').attributes("disabled")).toBeDefined();
    expect(w.get('[data-testid="helpers"]').find("[data-ai-mark]").exists()).toBe(false);
  });

  it("lets a row move the focus once the menu closes, and only that once", async () => {
    closed.length = 0;
    const focusAfter = vi.fn();
    const w = open([{ label: "Questions", testid: "q", focusAfter }, { label: "Helpers", testid: "helpers" }]);
    await w.get('[data-testid="q"]').trigger("click");
    await w.get('[data-testid="close"]').trigger("click");
    await nextTick();
    expect(focusAfter).toHaveBeenCalledTimes(1);
    expect(closed[0]!.defaultPrevented).toBe(true);
    await w.get('[data-testid="helpers"]').trigger("click");
    await w.get('[data-testid="close"]').trigger("click");
    await nextTick();
    expect(focusAfter).toHaveBeenCalledTimes(1);
    expect(closed[1]!.defaultPrevented).toBe(false);
  });
});
