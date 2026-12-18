/**
 * Spec one-set-of-books B.2 (collected): one community's allocation rows go through every
 * former collected caller (hub, desk, Home tile and sparkline, Money glance) and give one
 * answer for the month: `summariseMoney().collected`, whose `months` ends with it.
 */
import { describe, it, expect } from "vitest";
import { collectedCents, collectedMonths, summariseMoney } from "#core/shared/money/summary";

const tx = (over: Record<string, unknown> = {}) => ({ status: "succeeded", livemode: true, method: "card", ...over });
const row = (id: string, amount: number, date: string, transaction: unknown, extra: Record<string, unknown> = {}) => ({
  id, kind: "payment", amount, date, payment_request: "c1", transaction, ...extra,
});
const TODAY = "2026-12-17";
const rows = [
  row("dec1", 100, "2026-12-03", tx()),
  row("dec2", 50, "2026-12-10", tx({ method: "check", livemode: null })),
  row("decRefund", -20, "2026-12-11", tx(), { kind: "refund" }),
  row("decPending", 999, "2026-12-12", tx({ status: "pending" })),
  row("decTest", 999, "2026-12-12", tx({ livemode: false })),
  row("decMemo", 999, "2026-12-12", tx({ method: "credit_memo" })),
  row("decHeld", 999, "2026-12-12", tx(), { kind: "credit", payment_request: null }),
  row("nov1", 300, "2026-11-30", tx()),
  row("old", 500, "2025-11-05", tx()), // outside the twelve months
] as never[];

describe("collected: one answer from every former caller", () => {
  const summary = summariseMoney({ today: TODAY, allocations: rows, charges: [], mode: "live" });

  it("the hub's month is settled, this-mode money by the day it arrived", () => {
    expect(summary.collected.amount).toBe(130);
    expect(collectedCents(rows, "live", "2026-12-01", "2026-12-31")).toBe(13000);
  });

  it("Home's tile and sparkline read the same months, and the last one is the hub's figure", () => {
    expect(summary.months).toHaveLength(12);
    expect(summary.months.at(-1)).toMatchObject({ key: "2026-12", amount: summary.collected.amount });
    expect(summary.months.at(-2)).toMatchObject({ key: "2026-11", amount: 300 });
    expect(summary.months.reduce((s, m) => s + m.amount, 0)).toBe(430);
    expect(collectedMonths(rows, "live", TODAY)).toEqual(summary.months);
  });

  it("the Money glance's 'this month' is that same figure", () => {
    expect(summary.collected.amount).toBe(summary.months.at(-1)!.amount);
  });
});
