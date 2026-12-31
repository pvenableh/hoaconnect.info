/** The split preview (docs/plan-loan-tracking.md §4.3): its words, and Label sends only what can be split. */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, ref, useId, watch } from "vue";
import SplitPreview from "~/components/Finances/Loan/SplitPreview.vue";

Object.assign(globalThis, { computed, ref, useId, watch });

const lines = [{ amount: -100, kind: "loan_principal", loan: "L" }];
const at = { name: "ACH FIRST HARBOR", amount: -624514, draw: false, old: false, interest: null, principal: null, source: null, left: null, first: null, owedAfter: null, lines: [] as unknown[] };

describe("SplitPreview", () => {
  it("says each row's parts or why it is left, and labels the split ones", async () => {
    vi.stubGlobal("$fetch", vi.fn(async () => ({
      rows: [
        { ...at, rowId: "a", date: "2027-02-01", interest: 297917, principal: 326597, source: "Worked out at 6.50% by HOA Connect.", lines },
        { ...at, rowId: "b", date: "2027-03-01", left: "odd_amount" },
        { ...at, rowId: "c", date: "2027-04-01", left: "earlier_unlabelled", first: "2027-03-01" },
      ],
      closedYears: [2026], sharedMonths: ["2027-01"], kept: 2,
    })));
    const label = vi.fn(async () => true);
    const w = mount(SplitPreview, {
      props: { orgId: "o", loanId: "L", label },
      global: { stubs: { AppButton: { template: "<button><slot /></button>" }, AppInput: true, Label: { template: "<label><slot /></label>" } } },
    });
    await flushPromises();
    const text = w.text();
    expect(text).toContain("$2,979.17 interest, $3,265.97 principal");
    expect(text).toContain("An early paydown?");
    expect(text).toContain("Label Mar 1, 2027 first.");
    expect(text).toContain("Payments in 2026 are left as they are");
    expect(text).toContain("January 2027");
    await w.get('[data-testid="split-confirm"]').trigger("click");
    expect(label).toHaveBeenCalledWith([{ rowId: "a", lines }]);
    vi.unstubAllGlobals();
  });
});
