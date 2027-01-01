/** What a project cost (core/shared/projects/payments.ts). */
import { describe, expect, it } from "vitest";
import { leftOfRow, paidByStep, paymentMatches, projectCost, type ProjectPayment } from "#core/shared/projects/payments";

const pay = (amount: number, label: string, stepId: string | null = null): ProjectPayment => ({ id: `${label}${amount}`, date: "2023-01-26", amount, label, stepId, hasPaper: null, vendorId: null });

describe("projectCost", () => {
  it("adds payments up by what they were for, to the cent, largest first", () => {
    const c = projectCost({ payments: [pay(40838.4, "Roof contract"), pay(4565.58, "Permits"), pay(68064, "roof contract ")], budget_amount: "100000" });
    expect(c.paid).toBe(113467.98);
    expect(c.over).toBe(13467.98);
    expect(c.groups.map((g) => [g.label, g.amount])).toEqual([["Roof contract", 108902.4], ["Permits", 4565.58]]);
    expect(Math.round(c.groups.reduce((n, g) => n + g.pct, 0))).toBe(100);
  });

  it("counts current expenses beside past payments, and the typed total only without either", () => {
    expect(projectCost({ payments: [pay(10, "A")], expense_total: 5, actual_spend: 99 })).toMatchObject({ paid: 15, budget: null, over: null });
    expect(projectCost({ payments: [], expense_total: 0, actual_spend: "99.50" })).toEqual({ paid: 99.5, budget: null, over: null, groups: [] });
  });
});

it("sums a step's payments", () => {
  expect(paidByStep([pay(0.1, "A", "s"), pay(0.2, "B", "s"), pay(9, "C")])).toEqual(new Map([["s", 0.3]]));
});

it("says what is left of a bank payment, never below zero", () => {
  expect(leftOfRow(-97314, [68064])).toBe(29250);
  expect(leftOfRow(-10, ["10.00", 1])).toBe(0);
});

it("finds a payment by name, vendor, date or amount", () => {
  const c = { name: "WITHDRAWAL 01/26", vendor: "Acme Roofing", date: "2023-01-26", total: 97314 };
  expect(["acme", "$97,314", "2023-01 withdrawal", ""].map((q) => paymentMatches(c, q))).toEqual([true, true, true, true]);
  expect(paymentMatches(c, "plumber")).toBe(false);
});
