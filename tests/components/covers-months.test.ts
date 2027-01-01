/** "Covers more than one month?" and the budget by month (docs/spec-finance-dashboard.md §9). */
import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { useId } from "vue";

vi.stubGlobal("useId", useId);
const { default: CoversMonths } = await import("../../app/components/Finance/CoversMonths.vue");
const { default: BudgetMonths } = await import("../../app/components/Finance/BudgetMonths.vue");
const global = { stubs: { AppButton: { template: "<button><slot /></button>" }, Label: { template: "<label><slot /></label>" } } };

describe("the months a payment covers", () => {
  const show = (from: string, to: string) => mount(CoversMonths, { props: { from, to, cents: 120000, paid: "2026-02" }, global });
  it("is one closed line until asked, then a year from the month it was paid", async () => {
    const w = show("", "");
    expect(w.find("select").exists()).toBe(false);
    await w.find("[data-testid=covers-open]").trigger("click");
    expect(w.emitted("change")).toEqual([["2026-02", "2027-01"]]);
  });
  it("says the sum, keeps the length when the first month moves, and clears", async () => {
    const w = show("2026-02", "2028-01");
    expect(w.text()).toContain("$1,200 ÷ 24 months = $50 a month.");
    await w.find("[data-testid=covers-from]").setValue("2026-03");
    await w.find("[data-testid=covers-math] button").trigger("click");
    expect(w.emitted("change")).toEqual([["2026-03", "2028-02"], ["", ""]]);
  });
});

describe("the budget by month", () => {
  it("shows twelve months that add up to the year, in the fiscal year's order", () => {
    const uneven = Array.from({ length: 12 }, (_, i) => (i === 2 ? 300 : 0));
    const w = mount(BudgetMonths, { props: { startMonth: 7, lines: [{ kind: "expense", category: "utilities", amount: 100, months: null }, { kind: "expense", category: "insurance", amount: 300, months: uneven }] as never } });
    const cells = (sel: string) => w.findAll(`${sel} td`).map((c) => c.text());
    expect(w.findAll("thead th").map((t) => t.text()).slice(1, 3)).toEqual(["Jul", "Aug"]);
    expect(cells('[data-line="expense:utilities"]')).toEqual([...Array(11).fill("$8.33"), "$8.37", "$100"]);
    expect(cells('[data-total="expense"]')[2]).toBe("$308.33");
    expect(cells('[data-total="expense"]').at(-1)).toBe("$400");
    expect(w.text()).toContain("Nothing budgeted.");
  });
});
