/**
 * Resident payments on a phone (docs/plan-ux-rollout.md W1.1): the history is
 * one grouped list per month, newest first, each row opening its charge (or
 * Stripe's receipt when it names none).
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { groupByMonth, monthKeyOf, monthLabel } from "#core/shared/month-groups";
import PaymentHistoryMonths from "../../app/components/Payment/HistoryMonths.vue";

const AppGroupedList = defineComponent({ setup: (_, { slots }) => () => h("div", { class: "list" }, slots.default?.()) });
const AppGroupedRow = defineComponent({
  props: ["title", "meta", "trailing", "to"],
  setup: (p) => () => h(p.to ? "a" : "div", { href: p.to, class: "row" }, [p.title, " | ", p.meta, " | ", p.trailing]),
});

describe("groupByMonth", () => {
  it("keeps the caller's order and labels months, the year only when it is not this one", () => {
    const rows = [
      { d: "2026-12-03T10:00:00Z" },
      { d: "2026-12-01" },
      { d: "2026-11-20" },
      { d: "2025-11-20" },
      { d: null },
    ];
    const g = groupByMonth(rows, (r) => r.d, { currentYear: 2026, undatedLabel: "Earlier" });
    expect(g.map((x) => [x.label, x.items.length])).toEqual([
      ["December", 2],
      ["November", 1],
      ["November 2025", 1],
      ["Earlier", 1],
    ]);
  });
  it("reads a bare calendar day as written, not as UTC midnight", () => {
    expect(monthKeyOf("2026-12-01")).toBe("2026-12");
    expect(monthKeyOf("not a date")).toBeNull();
    expect(monthLabel("2026-03")).toBe("March 2026");
  });
});

describe("PaymentHistoryMonths", () => {
  const mountIt = (rows: any[]) =>
    mount(PaymentHistoryMonths, {
      props: {
        rows,
        chargePath: (id: string | number) => `/demo/payments/${id}`,
        formatDate: (d: string | null | undefined) => (d ? d.slice(0, 10) : "—"),
        currency: (v: number) => `$${v.toFixed(2)}`,
      },
      global: { components: { AppGroupedList, AppGroupedRow } },
    });

  it("groups by month and links each row to its charge, or to the receipt", () => {
    const year = new Date().getFullYear();
    const w = mountIt([
      { id: "tx-1", description: "Dues", date: `${year}-12-02`, amount: 125, receiptUrl: "https://pay.example/r1", chargeId: "c1" },
      { id: "tx-2", description: "Fee", date: `${year}-12-01`, amount: 25, receiptUrl: "https://pay.example/r2", chargeId: null },
      { id: "req-3", description: "Dues", date: `${year}-11-02`, amount: 125, receiptUrl: null, chargeId: "c3" },
    ]);
    const months = w.findAll("[data-testid=payments-history-month]").map((m) => m.text());
    expect(months).toEqual(["December", "November"]);
    const links = w.findAll("a.row").map((a) => a.attributes("href"));
    expect(links).toEqual(["/demo/payments/c1", "https://pay.example/r2", "/demo/payments/c3"]);
    expect(w.text()).toContain("$125.00");
  });
});
