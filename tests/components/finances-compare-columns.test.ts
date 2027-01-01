/** Compare Years' columns and verdicts (docs/spec-finance-dashboard.md §10): what each says, and what is red. */
import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { computed } from "vue";
import CompareColumns from "~/components/Finances/CompareColumns.vue";
import CompareVerdict from "~/components/Finances/CompareVerdict.vue";
import { shortMoney } from "~/components/Finances/money";

vi.stubGlobal("computed", computed);

describe("the columns", () => {
  const show = (c: object) => mount(CompareColumns, { props: { height: 100, columns: [{ key: 2025, label: "2025", spent: 120, ...c }] } });
  it("says the year's figures, with red only above the budget", () => {
    const over = show({ budget: 100, firstBudget: 150 });
    expect(over.get('[role="img"]').attributes("aria-label")).toBe("2025: $120 spent, budget $100, first budget $150");
    expect(over.findAll(".cmp-col--over")).toHaveLength(1);
    expect(over.findAll(".cmp-line--first")).toHaveLength(1);
    expect(show({ budget: 130 }).find(".cmp-col--over").exists()).toBe(false);
  });
  it("is striped and says at least where something is missing, with no line without a budget", () => {
    const part = show({ atLeast: true });
    expect(part.get('[role="img"]').attributes("aria-label")).toBe("2025: at least $120 spent");
    expect(part.find(".cmp-col--part").exists()).toBe(true);
    expect(part.find(".cmp-line").exists()).toBe(false);
  });
});

it("says over, under, or that it can't", () => {
  const say = (props: object) => mount(CompareVerdict, { props: { spent: 120.4, budget: 100, atLeast: false, ...props } as never }).text();
  expect(say({ verdict: "over" })).toBe("$20 over");
  expect(say({ verdict: "over", exact: true, atLeast: true })).toBe("At least $20.40 over");
  expect(say({ verdict: "under", budget: 150 })).toBe("$30 under");
  expect(say({ verdict: "unsure" })).toBe("Can't say yet");
  expect(say({ verdict: "none", budget: null })).toBe("No budget");
});

it("shortens an amount for a phone", () => {
  expect([0, 950, 48000, 122804, 1_250_000, -1500].map(shortMoney)).toEqual(["$0", "$950", "$48k", "$122.8k", "$1.3m", "−$1.5k"]);
});
