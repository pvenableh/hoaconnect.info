/**
 * The cost marks (docs/plan-ai-companion.md §3.4). The spend mark is a tab stop
 * with its sentence in the page for a screen reader; inside a list that owns
 * its keys it is `inert`; the free mark says its words out loud.
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import AiSpendMark from "../../app/components/ai/AiSpendMark.vue";
import AiFreeMark from "../../app/components/ai/AiFreeMark.vue";

const SENTENCE = "Uses AI. Spends credits from your community's balance.";
const Icon = defineComponent({ props: { name: String }, setup: (p) => () => h("i", { "data-icon": p.name }) });
const passthrough = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const stubs = { Icon, AppTooltipContent: passthrough };

describe("AiSpendMark", () => {
  it("is reachable by Tab and reads its sentence to a screen reader", () => {
    const w = mount(AiSpendMark, { global: { stubs } });
    const mark = w.get("[data-ai-mark=spend]");
    expect(mark.attributes("tabindex")).toBe("0");
    expect(mark.find(".sr-only").text()).toBe(SENTENCE);
    expect(mark.get("[data-icon]").attributes("aria-hidden")).toBe("true");
  });

  it("inside a list that owns its keys it is no tab stop, and still has the sentence", () => {
    const w = mount(AiSpendMark, { props: { inert: true }, global: { stubs } });
    const mark = w.get("[data-ai-mark=spend]");
    expect(mark.attributes("tabindex")).toBeUndefined();
    expect(mark.attributes("title")).toBe(SENTENCE);
    expect(mark.find(".sr-only").text()).toBe(SENTENCE);
  });

  it("can carry visible words, which the sentence does not repeat to a screen reader", () => {
    const w = mount(AiSpendMark, { props: { label: "Uses credits" }, global: { stubs } });
    expect(w.text()).toContain("Uses credits");
    expect(w.find("[aria-hidden=true].type-micro").exists()).toBe(true);
  });
});

describe("AiFreeMark", () => {
  it("says the plan's words by default, and takes no tab stop", () => {
    const w = mount(AiFreeMark, { global: { stubs } });
    expect(w.text()).toBe("Free · from your records");
    expect(w.get("[data-ai-mark=free]").attributes("tabindex")).toBeUndefined();
  });
});
