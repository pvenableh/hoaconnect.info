import { describe, it, expect } from "vitest";
import { LATE_FEE_DEFAULTS, lateFeePolicyOf, lateFeeSentence, lateFeeSettingsOf } from "../../core/shared/billing/late-fee-defaults";
import { lateFeesToApply, type ChargeLike } from "../../core/shared/billing/engine";

const s = (o: Partial<Parameters<typeof lateFeeSentence>[0]> = {}) =>
  lateFeeSentence({ amount: 25, kind: "flat", repeat: "once", cap: null, graceDays: 15, ...o });

describe("lateFeeSentence", () => {
  it("flat, once", () => expect(s()).toBe("A $25 fee is added 15 days after the due date, once."));
  it("percent, monthly, with a cap", () =>
    expect(s({ amount: 5, kind: "percent", repeat: "monthly", cap: 50 })).toBe(
      "A 5% fee, of what is still owed, is added 15 days after the due date, and again each month it is still unpaid, up to $50 in fees per charge.",
    ));
  it("cents, one day, zero grace, no amount", () => {
    expect(s({ amount: 12.5, graceDays: 1 })).toContain("$12.50 fee is added 1 day after");
    expect(s({ graceDays: 0 })).toContain("on the day after the due date");
    expect(s({ amount: 0 })).toBe("Enter an amount to see how the fee works.");
  });
});

describe("late-fee default", () => {
  it("is grace 15, flat, once, no cap", () => {
    expect(LATE_FEE_DEFAULTS).toEqual({ graceDays: 15, kind: "flat", repeat: "once", cap: null });
  });
  it("fills what was never saved, for the form and the worker alike", () => {
    expect(lateFeeSettingsOf({ late_fee_enabled: true, late_fee_amount: 25 })).toEqual({
      enabled: true, amount: 25, kind: "flat", percent: null, repeat: "once", cap: null, graceDays: 15,
    });
    expect(lateFeePolicyOf({ late_fee_enabled: true, late_fee_amount: 25 })).toEqual({
      enabled: true, amount: 25, kind: "flat", percent: null, repeat: "once", cap: null, grace_days: 15,
    });
  });
  it("keeps a saved grace of 0 and saved choices", () => {
    expect(lateFeeSettingsOf({ payment_grace_period_days: 0 }).graceDays).toBe(0);
    const p = lateFeePolicyOf({ late_fee_kind: "percent", late_fee_repeat: "monthly", late_fee_cap: "40", payment_grace_period_days: 0 });
    expect(p).toMatchObject({ kind: "percent", repeat: "monthly", cap: 40, grace_days: 0 });
  });
});

const charge = (o: Partial<ChargeLike> = {}): ChargeLike =>
  ({ id: "c1", member: "m1", unit: "u1", status: "active", request_type: "monthly_dues", amount: 100, amount_remaining: 100, due_date: "2026-03-01", ...o }) as ChargeLike;

describe("engine reads the default", () => {
  it("a policy without grace waits the default 15 days; a stored 0 does not wait", () => {
    const org = { late_fee_enabled: true, late_fee_amount: 10 };
    expect(lateFeesToApply([charge()], lateFeePolicyOf(org), "2026-03-16")).toEqual([]);
    expect(lateFeesToApply([charge()], lateFeePolicyOf(org), "2026-03-17")).toHaveLength(1);
    expect(lateFeesToApply([charge()], lateFeePolicyOf({ ...org, payment_grace_period_days: 0 }), "2026-03-02")).toHaveLength(1);
  });
  it("each kind, repeat and cap", () => {
    const base = { late_fee_enabled: true, late_fee_amount: 10, payment_grace_period_days: 0 };
    expect(lateFeesToApply([charge()], lateFeePolicyOf({ ...base, late_fee_kind: "percent" }), "2026-03-05")[0].amount).toBe(10);
    expect(lateFeesToApply([charge({ amount_remaining: 80 })], lateFeePolicyOf({ ...base, late_fee_kind: "percent" }), "2026-03-05")[0].amount).toBe(8);
    expect(lateFeesToApply([charge()], lateFeePolicyOf({ ...base, late_fee_repeat: "monthly" }), "2026-04-05")[0].period).toBe("2026-04");
    expect(lateFeesToApply([charge()], lateFeePolicyOf({ ...base, late_fee_cap: 4 }), "2026-03-05")[0].amount).toBe(4);
    const fed = charge({ id: "f1", request_type: "late_fee", source_id: "c1", amount: 4, period_start: "2026-03-05", status: "paid", amount_remaining: 0 });
    expect(lateFeesToApply([charge(), fed], lateFeePolicyOf({ ...base, late_fee_repeat: "monthly", late_fee_cap: 4 }), "2026-04-05")).toEqual([]);
  });
});
