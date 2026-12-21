import { describe, it, expect } from "vitest";
import { lateFeeRefusal, orderRefusal, paymentRulesOf } from "#core/shared/payments/florida";

const draft = (over = {}) => ({ enabled: true, kind: "greater_of", amount: 25, percent: 5, repeat: "once", ...over });

describe.each(["fl_718", "fl_720"])("Florida rules for %s", (law) => {
  const rules = paymentRulesOf({ governing_law: law });

  it("fixes the order and offers no card-only fee", () => {
    expect(rules).toMatchObject({ law, order: "interest_first", maxInterest: 18, ownerCardFeeOffered: false });
    expect(orderRefusal(rules, "interest_first")).toBeNull();
    for (const order of ["due_date_then_type", "due_date_only", "fees_last", null]) expect(orderRefusal(rules, order)).toMatch(/Florida/);
  });

  it("allows the greater of $25 or 5%, once", () => {
    for (const ok of [draft(), draft({ kind: "flat" }), draft({ kind: "percent", amount: 5 }), draft({ amount: 10, percent: 3 }), draft({ enabled: false, amount: 90 })]) {
      expect(lateFeeRefusal(rules, ok)).toBeNull();
    }
  });

  it("refuses more, and monthly fees", () => {
    expect(lateFeeRefusal(rules, draft({ kind: "flat", amount: 30 }))).toMatch(/Choose “the greater of”/);
    expect(lateFeeRefusal(rules, draft({ kind: "percent", amount: 6 }))).toMatch(/at most the greater of/);
    expect(lateFeeRefusal(rules, draft({ amount: 26 }))).toMatch(/at most the greater of/);
    expect(lateFeeRefusal(rules, draft({ percent: 6 }))).toMatch(/at most the greater of/);
    expect(lateFeeRefusal(rules, draft({ repeat: "monthly" }))).toBe("Florida allows one late fee for each late installment.");
  });
});

describe("a community with no Florida law", () => {
  it("has nothing fixed", () => {
    for (const org of [{}, { governing_law: "other" }, { governing_law: "fl_719" }]) {
      const rules = paymentRulesOf(org);
      expect(rules).toMatchObject({ law: null, order: null, lateFee: null, ownerCardFeeOffered: true });
      expect(orderRefusal(rules, "fees_last")).toBeNull();
      expect(lateFeeRefusal(rules, draft({ kind: "flat", amount: 90, repeat: "monthly" }))).toBeNull();
    }
  });
});
