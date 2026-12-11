/**
 * The settings shape (docs/plan-ux-rollout.md W4.6, decision D5): a grouped row
 * with `button` is a real button that opens its sheet, with the chevron; an
 * `accent` row ("Add a vehicle") draws no chevron.
 */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, resolveComponent } from "vue";
import AppGroupedRow from "../../app/components/App/GroupedRow.vue";

vi.stubGlobal("resolveComponent", resolveComponent);

const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots }) => () => h("a", { href: p.to }, slots.default?.()) });
const Icon = defineComponent({ props: ["name"], setup: (p) => () => h("i", { "data-icon": p.name }) });
const global = { components: { NuxtLink, Icon } };

describe("AppGroupedRow as a button", () => {
  it("renders a type=button with the chevron and emits click", async () => {
    const onClick = vi.fn();
    const w = mount(AppGroupedRow, { props: { title: "Mailing address", meta: "No separate mailing address", button: true }, attrs: { onClick }, global });
    expect(w.element.tagName).toBe("BUTTON");
    expect(w.attributes("type")).toBe("button");
    expect(w.find("[data-icon='lucide:chevron-right']").exists()).toBe(true);
    await w.trigger("click");
    expect(onClick).toHaveBeenCalledOnce();
  });
  it("an accent action row shows its icon and no chevron", () => {
    const w = mount(AppGroupedRow, { props: { title: "Add a vehicle", button: true, accent: true, icon: "lucide:plus" }, global });
    expect(w.find("[data-icon='lucide:plus']").exists()).toBe(true);
    expect(w.find("[data-icon='lucide:chevron-right']").exists()).toBe(false);
    expect(w.find(".type-card.t-text-accent").text()).toBe("Add a vehicle");
  });
  it("a link stays a link", () => {
    const w = mount(AppGroupedRow, { props: { title: "Unit 2104", to: "/demo/units/1" }, global });
    expect(w.element.tagName).toBe("A");
  });
});
