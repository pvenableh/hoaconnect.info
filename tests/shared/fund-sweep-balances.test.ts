/**
 * A done sweep (I Moved It, docs/spec-fund-routing.md §6) moves money between
 * banks, not between funds: the Reserve share of a payment was already
 * Reserve's when it was allocated. Fund balances must not count it twice.
 */
import { describe, expect, it } from "vitest";
import { fundBalances } from "#core/shared/funds/balances";
import { sweepSuggestions } from "#core/shared/funds/sweep";
import { isBankMove } from "#core/shared/funds/bank-move";

const funds = [
  { id: "op", name: "Operating", kind: "operating", status: "active", opening_balance: 0 },
  { id: "res", name: "Reserve", kind: "reserve", status: "active", opening_balance: 0 },
];
const accounts = [
  { id: "chk", fund: "op", status: "active", receives_payments: true },
  { id: "sav", fund: "res", status: "active" },
];
const paidOut = { id: "t1", method: "card", payout: { status: "paid" } };
const allocations = [
  { id: "a1", fund: "op", kind: "payment", amount: 426.66, date: "2026-12-01", account: "chk", transaction: paidOut },
  { id: "a2", fund: "res", kind: "payment", amount: 106.67, date: "2026-12-01", account: "chk", transaction: paidOut },
];
const balanceOf = (transfers: any[]) =>
  Object.fromEntries(fundBalances({ funds, allocations, expenses: [], transfers }).map((b) => [b.fundId, b.balance]));

describe("a done sweep does not move fund balances", () => {
  it("the sweep owes Reserve its share, and once moved the balances are what was allocated", () => {
    const owed = sweepSuggestions({ operatingFundId: "op", funds, accounts, allocations, expenses: [], transfers: [], linkedTransferIds: [], deposits: false, routed: null } as never);
    expect(owed.map((i) => [i.fromFundId, i.toFundId, i.owedCents])).toEqual([["op", "res", 10667]]);
    expect(balanceOf([])).toEqual({ op: 426.66, res: 106.67 });

    const swept = {
      id: "x1", from_fund: "op", to_fund: "res", amount: 106.67, status: "done", date: "2026-12-09", source: "manual",
      from_account: "chk", to_account: "sav", reason: "Reserve's share of 1 payment since Dec 1. Moved at the bank Dec 9.",
    };
    expect(balanceOf([swept])).toEqual({ op: 426.66, res: 106.67 });
    const after = sweepSuggestions({ operatingFundId: "op", funds, accounts, allocations, expenses: [], transfers: [swept], linkedTransferIds: ["x1"], deposits: false, routed: null } as never);
    expect(after.filter((i) => !i.waiting && i.owedCents > 0)).toEqual([]);
  });
});

describe("isBankMove: only the rows I Moved It writes", () => {
  it("I Moved It's two reasons; never a bank pair, a hand transfer or a reason that only mentions the bank", () => {
    expect(isBankMove({ source: "manual", reason: "Reserve's share of 6 payments since Nov 30. Moved at the bank Dec 9." })).toBe(true);
    expect(isBankMove({ source: "manual", reason: "A returned payment: Roof holds money that is Operating's. Check with your attorney before taking money out of a reserve account. Moved at the bank Dec 12." })).toBe(true);
    expect(isBankMove({ source: "bank_pair", reason: "Reserve's share of 1 payment. Moved at the bank Dec 9." })).toBe(false);
    expect(isBankMove({ source: "manual", reason: "Monthly reserve contribution" })).toBe(false);
    expect(isBankMove({ source: "manual", reason: "Moved at the bank Dec 9 after the board vote" })).toBe(false);
    expect(isBankMove({ source: null, reason: null })).toBe(false);
  });

  it("a transfer proposed by hand still moves both balances", () => {
    const hand = { id: "x2", from_fund: "op", to_fund: "res", amount: 100, status: "done", date: "2026-12-09", source: "manual", reason: "Year-end surplus to reserves" };
    expect(balanceOf([hand])).toEqual({ op: 326.66, res: 206.67 });
  });
});
