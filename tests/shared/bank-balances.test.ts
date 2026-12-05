import { describe, expect, it } from "vitest";
import { balanceTrend, fundVsBank } from "#core/shared/bank/balances";

describe("balanceTrend", () => {
  it("walks back from the current balance through posted rows", () => {
    const rows = [
      { amount: 100, date: "2026-12-06", pending: false },
      { amount: "-40.50", date: "2026-12-05" },
      { amount: 999, date: "2026-12-06", pending: true },
      { amount: 999, date: "2026-12-05", removed_at: "2026-12-06T00:00:00Z" },
      { amount: 7, date: "2026-11-01" },
    ];
    expect(balanceTrend({ currentCents: 500000, at: "2026-12-06T11:15:00Z" }, rows, 3)).toEqual([
      { date: "2026-12-04", cents: 494050 },
      { date: "2026-12-05", cents: 490000 },
      { date: "2026-12-06", cents: 500000 },
    ]);
  });

  it("no days, no points; month and year edges", () => {
    expect(balanceTrend({ currentCents: 1, at: "2026-12-06" }, [], 0)).toEqual([]);
    expect(balanceTrend({ currentCents: 1, at: "2026-01-01" }, [], 2).map((p) => p.date)).toEqual(["2025-12-31", "2026-01-01"]);
  });
});

describe("fundVsBank", () => {
  const funds = [
    { fundId: "op", kind: "operating", balance: 10000 },
    { fundId: "res", kind: "reserve", balance: 52000 },
    { fundId: "pool", kind: "special_assessment", balance: 0.1 },
  ];
  it("each fund beside its accounts; a null fund holds Operating; hidden, disconnected and unsynced count nothing", () => {
    const out = fundVsBank(funds, [
      { id: "chk", fund: null, status: "active", balance_current: "12000.00" },
      { id: "sav", fund: { id: "res" }, status: "active", balance_current: 50000 },
      { id: "card", fund: "op", status: "hidden", balance_current: -300 },
      { id: "old", fund: "res", status: "disconnected", balance_current: 1 },
      { id: "new", fund: "res", status: "active", balance_current: null },
    ]);
    expect(out).toEqual([
      { fundId: "op", fundCents: 1000000, bankCents: 1200000, differenceCents: 200000 },
      { fundId: "res", fundCents: 5200000, bankCents: 5000000, differenceCents: -200000 },
      { fundId: "pool", fundCents: 10, bankCents: 0, differenceCents: -10 },
    ]);
  });
  it("operatingFundId overrides the kind", () => {
    expect(fundVsBank(funds, [{ id: "chk", fund: null, balance_current: 1 }], { operatingFundId: "pool" })[2]!.bankCents).toBe(100);
  });
});
