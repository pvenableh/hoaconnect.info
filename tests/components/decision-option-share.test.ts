/** An owner sees their estimated share under an option's cost; anyone else sees the cost alone. */
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, ref } from "vue";

vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);

const { default: DecisionOption } = await import("../../app/components/decisions/DecisionOption.vue");

const option = { id: "a", key: "a", label: "Hotel Chic", summary: null, tags: [], cost: 18400, cost_note: null, images: [], attachments: [] };
const props = { option, index: 0, result: null, weightVoted: 0, weighting: null, kind: "ballot" as const, chosen: false, votable: false, busy: false, multiple: false };
const draw = (costShare: any) =>
  mount(DecisionOption, { props: { ...props, costShare }, global: { stubs: { Icon: true, AppButton: true, DecisionsImageLightbox: true } } });

describe("DecisionOption, your share", () => {
  it("shows the estimate and how it was worked out", () => {
    const line = draw({ fraction: 0.25, units: 1, of: 4, basis: "equal" }).get("[data-testid=option-your-share]");
    expect(line.text()).toContain("Your unit's share: about $4,600");
    expect(line.text()).toContain("Estimate, split equally between 4 units.");
  });

  it("shows nothing to someone who owns no unit", () => {
    expect(draw(null).find("[data-testid=option-your-share]").exists()).toBe(false);
  });
});
