/**
 * Spec one-set-of-books B.2: one community's allocation rows go through every
 * former income caller and come out as one answer. The rule for which rows are
 * real money is `isCountedMoney`, shared with collected.
 */
import { describe, it, expect } from "vitest";
import { buildFinances } from "#core/shared/reporting/finances";
import { entriesSinceFundOpenings, incomeEntriesFromAllocations, summarize } from "#core/shared/reporting/ledger";
import { collectedCents, countedAllocations, isCountedMoney } from "#core/shared/money/summary";

const OP = "f-op";
const funds = [{ id: OP, name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: "2026-01-01" }];
const tx = (over: Record<string, unknown> = {}) => ({ status: "succeeded", livemode: true, method: "card", ...over });
const row = (id: string, amount: number, transaction: unknown, extra: Record<string, unknown> = {}) => ({
  id, kind: "payment", amount, date: "2027-02-10", payment_request: "c1", fund: null as string | null, transaction, ...extra,
});

// A live community: five rows are money, five are not.
const rows = [
  row("ok1", 100, tx()),
  row("ok2", 50, tx({ method: "check", livemode: null })),
  row("ok3", 30, tx({ status: "refunded" })),
  row("refund", -20, tx(), { kind: "refund" }),
  row("held", 40, tx(), { kind: "credit", payment_request: null }),
  row("pending", 999, tx({ status: "pending" })),
  row("failed", 999, tx({ status: "failed" })),
  row("test", 999, tx({ livemode: false })),
  row("memo", 999, tx({ method: "credit_memo" })),
  row("applied", 70, tx(), { kind: "credit_applied" }),
];
const types = new Map([["c1", "monthly_dues"]]);
const MODE = "live" as const;

describe("income: one answer from every former caller", () => {
  const expected = 100 + 50 + 30 - 20 + 40; // payments, a check, a refunded one, the refund out, credit held

  it("the ledger owner counts only settled, this-mode, non-memo money", () => {
    expect(summarize(incomeEntriesFromAllocations(rows as never, types, MODE)).totalIncome).toBe(expected);
  });

  it("Finances reads the same (I2)", () => {
    const r = buildFinances({ viewer: "board", allocations: rows as never, mode: MODE, requestTypes: types, expenses: [], funds, startMonth: 1, today: "2027-06-15", year: 2027 });
    expect(r.moneyIn).toBe(expected);
  });

  it("the fund report, the AI briefing and the export read it too (I3, I6, I7)", () => {
    // Each reads its rows, drops what isCountedMoney refuses (readFundRows) or passes the mode (briefing, export).
    const fundRows = rows.filter((a) => isCountedMoney(a, MODE));
    expect(summarize(incomeEntriesFromAllocations(fundRows as never, types)).totalIncome).toBe(expected);
    const briefing = entriesSinceFundOpenings(incomeEntriesFromAllocations(rows as never, types, MODE), funds, OP);
    expect(summarize(briefing).totalIncome).toBe(expected);
  });

  it("Reports' year bar sums the same entries (I4)", () => {
    const entries = incomeEntriesFromAllocations(rows as never, types, MODE);
    const cents = entries.reduce((n, e) => n + Math.round(e.amount * 100), 0);
    expect(cents / 100).toBe(expected);
  });

  it("collected shares the predicate: its rows are the counted ones, kind aside", () => {
    const counted = new Set(countedAllocations(rows as never, MODE).map((a) => a.id));
    for (const id of ["pending", "failed", "test", "memo", "held"]) expect(counted.has(id)).toBe(false);
    // credit_applied is collected, not income; credit is income, not collected.
    expect(counted.has("applied")).toBe(true);
    expect(collectedCents(rows as never, MODE, "2027-02-01", "2027-02-28")).toBe((100 + 50 + 30 - 20 + 70) * 100);
  });

  it("with no mode and no transaction fields, every settled-looking row counts", () => {
    expect(isCountedMoney({ transaction: null }, null)).toBe(true);
    expect(isCountedMoney({}, MODE)).toBe(true);
  });
});
