import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import BalanceAmount from "../../app/components/Bank/BalanceAmount.vue";

const show = (amount: number | null) => {
  const w = mount(BalanceAmount, { props: { amount } });
  return { text: w.text(), red: w.classes().includes("text-destructive") };
};

describe("BalanceAmount", () => {
  it("shows a balance below zero in red with a minus", () => {
    expect(show(-1234.5)).toEqual({ text: "−$1,234.50", red: true });
  });
  it("leaves money held, zero and no amount plain", () => {
    expect(show(1234.5)).toEqual({ text: "$1,234.50", red: false });
    expect(show(0)).toEqual({ text: "$0.00", red: false });
    expect(show(null)).toEqual({ text: "$0.00", red: false });
  });
  it("does not call a fraction of a cent negative", () => {
    expect(show(-0.001)).toEqual({ text: "$0.00", red: false });
  });
});
