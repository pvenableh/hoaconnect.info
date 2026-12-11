/**
 * My spaces (docs/plan-ux-rollout.md W4.5): a resident's spaces as grouped
 * rows (the phone sheet and the desk list beside the map). Every field the old
 * cards showed is on the row; "Show" appears only for spaces on a drawn map;
 * the space picked on the map is the current row.
 */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";

vi.stubGlobal("useDirectusFiles", () => ({ getUrl: (id: string) => `/assets/${id}` }));

const { default: MySpacesList } = await import("../../app/components/spaces/MySpacesList.vue");

const AppGroupedList = defineComponent({ props: ["as"], setup: (p, { slots }) => () => h(p.as ?? "div", slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const Icon = defineComponent({ setup: () => () => h("i") });

const space = (id: string, extra: Record<string, unknown> = {}) => ({
  kind: "own" as const,
  id,
  label: `P-${id}`,
  type: { id: "t", label: "Parking", icon: "car" },
  map: { id: "m1", title: "North lot" },
  placement: { kind: "pin", x: 0.5, y: 0.5 },
  unit: { id: "u1", unit_number: "101" },
  starts_on: "2026-03-01",
  member_note: "Compact cars only",
  vehicles: [{ id: "v1", year: "2020", color: "Blue", make: "Honda", model: "Civic", license_plate: "ABC123", image: null }],
  ...extra,
});

const mountIt = (props: Record<string, unknown>) =>
  mount(MySpacesList, { props: props as any, global: { components: { AppGroupedList, AppButton, Icon } } });

describe("SpacesMySpacesList", () => {
  it("shows label, type · map, note, since and vehicles on each row", () => {
    const w = mountIt({ groups: [{ id: "u1", number: "101", spaces: [space("1")] }] });
    const row = w.get("[data-space='1']");
    expect(row.text()).toContain("P-1");
    expect(row.text()).toContain("Parking · North lot");
    expect(row.text()).toContain("Compact cars only");
    expect(row.text()).toContain("Yours since");
    expect(row.text()).toContain("ABC123");
    expect(w.find("h2").exists()).toBe(false); // one unit: no heading
  });

  it("heads each unit when there are several", () => {
    const w = mountIt({
      groups: [
        { id: "u1", number: "101", spaces: [space("1")] },
        { id: "u2", number: "102", spaces: [space("2")] },
      ],
      heading: "h3",
    });
    expect(w.findAll("h3.type-section").map((x) => x.text())).toEqual(["Unit 101", "Unit 102"]);
  });

  it("offers Show only for spaces on a drawn map, and emits locate", async () => {
    const w = mountIt({ groups: [{ id: "u1", number: "101", spaces: [space("1"), space("2", { map: null })] }], locatable: new Set(["1"]) });
    expect(w.find("[aria-label='Show P-2 on the map']").exists()).toBe(false);
    await w.get("[aria-label='Show P-1 on the map']").trigger("click");
    expect(w.emitted("locate")).toEqual([["1"]]);
  });

  it("marks the space picked on the map as current", () => {
    const w = mountIt({ groups: [{ id: "u1", number: "101", spaces: [space("1"), space("2")] }], highlight: "2" });
    expect(w.get("[data-space='2']").attributes("aria-current")).toBe("true");
    expect(w.get("[data-space='1']").attributes("aria-current")).toBeUndefined();
  });
});
