/** Side by side (docs/spec-decision-track.md, slice 4): two or three options, image, cost and tags. */
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref } from "vue";
import { toggleCompare } from "#core/shared/decisions/compare";

vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);

const { default: Compare } = await import("../../app/components/decisions/Compare.vue");

const option = (key: string, over: Record<string, unknown> = {}) => ({
  id: key, key, label: `Rug ${key}`, summary: null, tags: [], cost: null, cost_note: null, images: [], attachments: [], ...over,
});
const AppButton = defineComponent({ setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const draw = (options: any[], costShare: any = null) => mount(Compare, { props: { options, costShare }, global: { components: { AppButton } } });
const columns = (w: ReturnType<typeof draw>) => w.findAll("[data-compare]").map((c) => c.attributes("data-compare"));

describe("toggleCompare", () => {
  it("keeps two or three, dropping the oldest pick for a fourth", () => {
    expect(toggleCompare(["a", "b", "c"], "d")).toEqual(["b", "c", "d"]);
    expect(toggleCompare(["a", "b", "c"], "b")).toEqual(["a", "c"]);
    expect(toggleCompare(["a", "c"], "a")).toEqual(["a", "c"]);
  });
});

describe("DecisionsCompare", () => {
  it("shows each option's picture, cost, tags and the owner's share", () => {
    const w = draw(
      [option("a", { cost: 400, tags: ["wool"], images: [{ id: "i", url: "/api/assets/i", title: "Wool rug" }] }), option("b")],
      { fraction: 0.25, units: 1, of: 4, basis: "equal" }
    );
    const [a, b] = w.findAll("[data-compare]");
    expect(a!.get("img").attributes("alt")).toBe("Wool rug");
    expect(a!.text()).toContain("$400");
    expect(a!.text()).toContain("Your unit's share: about $100 (estimate)");
    expect(a!.text()).toContain("wool");
    expect(b!.text()).toContain("No picture");
    expect(b!.text()).toContain("No cost given");
    // Two options: nothing to pick.
    expect(w.find("[data-testid=compare-pick-a]").exists()).toBe(false);
  });

  it("lets the reader pick among more than three, shown in ballot order", async () => {
    const w = draw(["a", "b", "c", "d"].map((k) => option(k)));
    expect(columns(w)).toEqual(["a", "b", "c"]);
    await w.get("[data-testid=compare-pick-d]").trigger("click");
    expect(columns(w)).toEqual(["b", "c", "d"]);
  });
});
