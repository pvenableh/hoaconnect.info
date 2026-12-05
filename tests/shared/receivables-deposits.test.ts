import { describe, expect, it } from "vitest";
import {
  canAddToDeposit,
  canVoidDeposit,
  depositClosedSummary,
  depositTotals,
  paymentNetCents,
} from "#core/shared/receivables/deposits";
import { buildDepositClosedEntry } from "#core/shared/ledger/entries";

describe("depositTotals", () => {
  it("sums count and total from the payments, Directus strings included", () => {
    const t = depositTotals({ status: "open" }, [
      { amount: "350.00", status: "succeeded" },
      { amount: 125.5, status: "succeeded" },
      { amount: "0.10", status: "succeeded" },
    ]);
    expect(t).toEqual({ count: 3, totalCents: 47560, bankCents: null, differenceCents: null });
  });

  it("counts a reversed payment at its net, and a fully refunded one at nothing", () => {
    const t = depositTotals({ status: "closed", bank_total: "500.00" }, [
      { amount: "300.00", status: "succeeded", refunded: "100.00" },
      { amount: "200.00", status: "refunded" },
      { amount: "300.00", status: "succeeded" },
    ]);
    expect(t.count).toBe(3);
    expect(t.totalCents).toBe(50000);
    expect(paymentNetCents({ amount: "200.00", status: "refunded", refunded: "50.00" })).toBe(15000);
  });

  it("leaves out rows that never were money", () => {
    const t = depositTotals({}, [
      { amount: 10, status: "failed" },
      { amount: 10, status: "canceled" },
      { amount: 10, status: "pending" },
      { amount: 10, status: "succeeded" },
    ]);
    expect(t).toMatchObject({ count: 1, totalCents: 1000 });
  });

  it("gives the bank difference: negative when the bank shows less", () => {
    const pays = [{ amount: "4330.00", status: "succeeded" }];
    expect(depositTotals({ bank_total: "4310.00" }, pays)).toMatchObject({ bankCents: 431000, differenceCents: -2000 });
    expect(depositTotals({ bank_total: "4330.00" }, pays).differenceCents).toBe(0);
    expect(depositTotals({ bank_total: 4340 }, pays).differenceCents).toBe(1000);
    expect(depositTotals({ bank_total: "" }, pays).differenceCents).toBeNull();
  });
});

describe("deposit status", () => {
  it("only an open deposit takes payments; a closed or void one refuses", () => {
    expect(canAddToDeposit({ status: "open" })).toBe(true);
    expect(canAddToDeposit({})).toBe(true);
    expect(canAddToDeposit({ status: "closed" })).toBe(false);
    expect(canAddToDeposit({ status: "void" })).toBe(false);
    expect(canAddToDeposit(null)).toBe(false);
  });

  it("voids only while open and empty", () => {
    expect(canVoidDeposit({ status: "open" }, 0)).toBe(true);
    expect(canVoidDeposit({ status: "open" }, 1)).toBe(false);
    expect(canVoidDeposit({ status: "closed" }, 0)).toBe(false);
  });
});

describe("depositClosedSummary", () => {
  const totals = (count: number, totalCents: number, bankCents: number | null) => ({
    count,
    totalCents,
    bankCents,
    differenceCents: bankCents == null ? null : bankCents - totalCents,
  });

  it("reads like the spec's sentence when the bank shows less", () => {
    expect(depositClosedSummary({ totals: totals(12, 433000, 431000), depositDate: "2026-12-04", reference: "88" })).toBe(
      "Deposit of 12 payments, $4,330.00, closed Dec 4 (slip 88); the bank total is $20.00 less."
    );
  });

  it("says when the bank matches or shows more, and handles one payment and no slip", () => {
    expect(depositClosedSummary({ totals: totals(1, 35000, 35000), depositDate: "2026-12-04" })).toBe(
      "Deposit of 1 payment, $350.00, closed Dec 4; the bank total matches."
    );
    expect(depositClosedSummary({ totals: totals(2, 1000, 1500), depositDate: "2026-12-04" })).toMatch(/is \$5\.00 more\.$/);
    expect(depositClosedSummary({ totals: totals(2, 1000, null), depositDate: null })).toBe("Deposit of 2 payments, $10.00, closed.");
  });
});

describe("buildDepositClosedEntry", () => {
  it("is board-only, sums from the totals, and names no household", () => {
    const totals = depositTotals({ bank_total: "4310.00" }, [
      { amount: "4000.00", status: "succeeded" },
      { amount: "330.00", status: "succeeded" },
    ]);
    const e = buildDepositClosedEntry({
      organizationId: "org-1",
      organizationName: "Oak Court HOA",
      deposit: { depositId: "dep-1", depositDate: "2026-12-04", reference: "88" },
      totals,
      actor: { userId: "u-1", name: "Ada Admin", email: "ada@example.com" },
      occurredAt: "2026-12-04T15:00:00.000Z",
    });
    expect(e.event_type).toBe("deposit_closed");
    expect(e.visibility).toBe("board");
    expect(e.summary).toBe("Deposit of 2 payments, $4,330.00, closed Dec 4 (slip 88); the bank total is $20.00 less.");
    expect(e.payload).toEqual({
      organization_name: "Oak Court HOA",
      deposit_id: "dep-1",
      deposit_date: "2026-12-04",
      reference: "88",
      count: 2,
      total: 4330,
      bank_total: 4310,
      difference: -20,
      currency: "USD",
    });
    expect(JSON.stringify(e.payload)).not.toMatch(/member|household|unit/i);
  });
});
