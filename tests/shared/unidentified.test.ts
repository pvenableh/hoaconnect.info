import { describe, expect, it } from "vitest";
import { alreadyAssignedWords, assignPlan, isUnidentified, unidentifiedTotals } from "#core/shared/money/unidentified";

describe("unnamed money", () => {
  it("is only what says so", () => {
    expect(isUnidentified({ unidentified: true })).toBe(true);
    for (const t of [null, {}, { unidentified: false }, { unidentified: null }]) expect(isUnidentified(t)).toBe(false);
  });

  it("is totalled in cents", () => {
    expect(unidentifiedTotals([{ amount: "0.10" }, { amount: 0.2 }])).toEqual({ count: 2, cents: 30 });
    expect(unidentifiedTotals(null)).toEqual({ count: 0, cents: 0 });
  });

  it("names who assigned it first", () => {
    expect(alreadyAssignedWords("Pat Lee", "Jane Smith")).toBe("Pat Lee assigned this payment to Jane Smith a moment ago.");
    expect(alreadyAssignedWords(null, " ")).toBe("Someone assigned this payment to another household a moment ago.");
  });

  it("splits by the apply order, or by the lines, with the rest as credit", () => {
    const charges = [
      { id: "b", remainingCents: 30000, dueDate: "2026-04-01", fundId: null },
      { id: "a", remainingCents: 30000, dueDate: "2026-03-01", fundId: null },
    ] as any[];
    const base = { amountCents: 40000, charges, order: "due_date_then_type" as const, operatingFundId: "op" };
    const auto = assignPlan({ ...base, picks: null });
    expect(auto.errors).toEqual([]);
    expect(auto.lines.map((l) => [l.chargeId, l.amountCents])).toEqual([["a", 30000], ["b", 10000]]);
    const picked = assignPlan({ ...base, picks: [{ chargeId: "b", cents: 30000 }] });
    expect(picked.lines.map((l) => [l.chargeId, l.amountCents])).toEqual([["b", 30000], [null, 10000]]);
    expect(assignPlan({ ...base, picks: [{ chargeId: "b", cents: 50000 }] }).errors.length).toBeGreaterThan(0);
  });
});
