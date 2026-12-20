/** The turnout meter on an open ballot: how many units voted, never what they chose. */
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed } from "vue";

vi.stubGlobal("computed", computed);

const { default: Meter } = await import("../../app/components/decisions/TurnoutMeter.vue");

describe("DecisionsTurnoutMeter", () => {
  it("says how many of the units voted, and fills that much", () => {
    const w = mount(Meter, { props: { voted: 19, eligible: 28, sentence: "19 of 28 units have voted" }, global: { stubs: { Icon: true } } });
    expect(w.text()).toBe("19 of 28 units have voted");
    const bar = w.get("[role=meter]");
    expect([bar.attributes("aria-valuenow"), bar.attributes("aria-valuemax")]).toEqual(["19", "28"]);
    expect(bar.get("div").attributes("style")).toMatch(/width: 67\.\d+%/);
  });
});
