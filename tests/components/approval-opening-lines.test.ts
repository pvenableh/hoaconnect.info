/**
 * FinanceApprovalOpeningLines: an opening list's homes on the board's card.
 * Compact (Review one by one) is always the list, without the heading, and a
 * `max` shows the first homes and says how many more there are.
 */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, ref } from "vue";

vi.stubGlobal("computed", computed);
vi.stubGlobal("usePhoneLayout", () => ref(false));

const { default: Lines } = await import("../../app/components/Finance/ApprovalOpeningLines.vue");
const line = (home: string, extra: Record<string, unknown> = {}) => ({ home, owner: `Owner ${home}`, fund: "Operating", cents: 1000, feesCents: 0, credit: false, note: null, ...extra });

describe("an opening list's lines", () => {
  it("is a table with a heading on the approval page at desktop", () => {
    const w = mount(Lines, { props: { lines: [line("201", { feesCents: 50, note: "Missed Q4" })] } });
    expect(w.find("h3").text()).toBe("Balances, home by home");
    expect(w.find("table").exists()).toBe(true);
    expect(w.text()).toContain("Missed Q4");
  });

  it("is a short list on a Review card, the first homes and how many more", () => {
    const w = mount(Lines, { props: { lines: ["1", "2", "3", "4", "5", "6", "7"].map((h) => line(h)), compact: true, max: 5 } });
    expect(w.find("h3").exists()).toBe(false);
    expect(w.find("table").exists()).toBe(false);
    expect(w.findAll("li").length).toBe(6);
    expect(w.find('[data-testid="approval-opening-lines-more"]').text()).toBe("And 2 more homes: open the approval for them all.");
  });

  it("says Credit for a credit and shows it as money back", () => {
    const w = mount(Lines, { props: { lines: [line("201", { credit: true, fund: null, cents: 300 })], compact: true } });
    expect(w.text()).toContain("Credit");
    expect(w.text()).toContain("−$3.00");
    expect(w.find('[data-testid="approval-opening-lines-more"]').exists()).toBe(false);
  });
});
