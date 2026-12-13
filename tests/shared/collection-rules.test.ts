/**
 * The collection rules (docs/spec-payments-desk.md §19, §14 for 4.9a): the
 * Florida presets, the rate history, and the words a payment's coverage is
 * said in under Florida's order.
 */
import { describe, expect, it } from "vitest";
import { heldCreditInMemory, interestChangeWords, nextRateHistory, PRESETS, withPreset } from "#core/shared/billing/collection-rules";
import { coversSentence } from "#core/shared/billing/covers";
import { allocatePayment } from "#core/shared/funds/allocate";
import { lateFeeSentence } from "#core/shared/billing/late-fee-defaults";
import type { QuoteLine } from "#core/shared/billing/quote";

describe("PRESETS (§19.1, §19.6)", () => {
  it.each(["fl_condo", "fl_hoa"] as const)("%s: greater of $25 or 5%, once, no cap, 18% simple, interest first", (p) => {
    expect(PRESETS[p]).toEqual({
      late_fee_kind: "greater_of",
      late_fee_amount: 25,
      late_fee_percent: 5,
      late_fee_repeat: "once",
      late_fee_cap: null,
      interest_enabled: true,
      interest_rate: 18,
      allocation_order: "interest_first",
    });
    // The declaration decides whether a fee may be charged at all: the preset never turns it on.
    expect(PRESETS[p]).not.toHaveProperty("late_fee_enabled");
    expect(PRESETS[p]).not.toHaveProperty("payment_grace_period_days");
  });

  it("lets the body's own values win over the preset's", () => {
    expect(withPreset("fl_condo", { interest_rate: 12, late_fee_enabled: true, late_fee_cap: undefined })).toMatchObject({ interest_rate: 12, late_fee_enabled: true, late_fee_cap: null, late_fee_percent: 5 });
    expect(withPreset(null, { interest_rate: 12 })).toEqual({ interest_rate: 12 });
  });
});

describe("the rate history", () => {
  const T = "2026-12-12";
  it("appends the rate in force when it changes, 0 when turned off, nothing otherwise", () => {
    const on = nextRateHistory([], { enabled: true, rate: 18 }, T);
    expect(on).toEqual([{ from: T, rate: 18 }]);
    expect(nextRateHistory(on!, { enabled: true, rate: 18 }, T)).toBeNull();
    expect(nextRateHistory(on!, { enabled: true, rate: 10 }, "2027-01-05")).toEqual([{ from: T, rate: 18 }, { from: "2027-01-05", rate: 10 }]);
    expect(nextRateHistory(on!, { enabled: false, rate: 18 }, "2027-01-05")).toEqual([{ from: T, rate: 18 }, { from: "2027-01-05", rate: 0 }]);
    // A rate changed while off is not in force.
    expect(nextRateHistory([], { enabled: false, rate: 12 }, T)).toBeNull();
    // Two changes on one day keep the last.
    expect(nextRateHistory(on!, { enabled: true, rate: 12 }, T)).toEqual([{ from: T, rate: 12 }]);
  });

  it("says the change in words", () => {
    expect(interestChangeWords({ enabled: false, rate: null }, { enabled: true, rate: 18 })).toBe("interest turned on at 18% a year");
    expect(interestChangeWords({ enabled: true, rate: 18 }, { enabled: true, rate: 10 })).toBe("interest rate 18% → 10% a year");
    expect(interestChangeWords({ enabled: true, rate: 18 }, { enabled: false, rate: 18 })).toBe("interest turned off");
    expect(interestChangeWords({ enabled: true, rate: 18 }, { enabled: true, rate: 18 })).toBeNull();
  });
});

describe("the words for a payment under Florida's order", () => {
  it("says interest, the late fee, then the dues, in the order they are applied", () => {
    const charges = [
      { id: "dues", fundId: null, remainingCents: 40000, dueDate: "2026-12-01", requestType: "monthly_dues", createdAt: null, title: "December dues" },
      { id: "fee", fundId: null, remainingCents: 2500, dueDate: "2026-12-17", requestType: "late_fee", createdAt: null, title: "Late fee" },
      { id: "int", fundId: null, remainingCents: 658, dueDate: "2027-01-01", requestType: "interest", createdAt: null, title: "Interest" },
    ];
    const kind = (t: string) => (t === "monthly_dues" ? "charge" : t) as QuoteLine["kind"];
    const lines: QuoteLine[] = allocatePayment({ amountCents: 10000, charges, order: "interest_first", operatingFundId: "op" })
      .lines.filter((l) => l.chargeId)
      .map((l) => {
        const c = charges.find((x) => x.id === l.chargeId)!;
        return { chargeId: c.id, fundId: "op", title: c.title, cents: l.amountCents, kind: kind(c.requestType), owesCents: c.remainingCents };
      });
    const said = coversSentence(lines, { bills: [], order: "interest_first" });
    expect(said.sentence).toBe("This pays $6.58 of interest, the $25.00 late fee and $68.42 of December dues.");
    expect(said.orderNote).toBe("Your community applies every payment to interest and fees first, then to dues.");
  });

  it("says the greater-of fee", () => {
    expect(lateFeeSentence({ amount: 25, percent: 5, kind: "greater_of", repeat: "once", cap: null, graceDays: 15 })).toBe(
      "The greater of $25 or 5% of the installment is added 15 days after the due date, once.",
    );
  });
});

describe("held credit, as the worker applies it first", () => {
  it("takes what the credit pays off each charge, and dates it the run's day", () => {
    const charges = [{ id: "c1", member: "m1", request_type: "monthly_dues" as const, status: "overdue" as const, amount: 400, amount_paid: 0, amount_remaining: 400, due_date: "2026-11-01" }];
    const credit = [{ transaction: "t1", member: "m1", payment_request: null, amount: 150, date: "2026-11-20" }];
    const r = heldCreditInMemory(charges, credit, "interest_first", "op", "2026-12-13");
    expect(r.charges[0]!.amount_remaining).toBe(250);
    expect(r.allocations).toEqual([{ charge: "c1", date: "2026-12-13", cents: 15000 }]);
  });
});
