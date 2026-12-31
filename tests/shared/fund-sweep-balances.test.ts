/**
 * A done sweep (I Moved It, docs/spec-fund-routing.md §6) moves money between
 * banks, not between funds: the Reserve share of a payment was already
 * Reserve's when it was allocated. Fund balances must not count it twice.
 */
import { describe, expect, it } from "vitest";
import { fundBalances } from "#core/shared/funds/balances";
import { dueBetweenFunds } from "#core/shared/bank/holdings";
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
  Object.fromEntries(fundBalances({ coveredFees: [], loans: [], funds, allocations, expenses: [], transfers }).map((b) => [b.fundId, b.balance]));

describe("a done sweep does not move fund balances", () => {
  it("the sweep owes Reserve its share, and once moved the balances are what was allocated", () => {
    const owed = sweepSuggestions({ loans: [], operatingFundId: "op", funds, accounts, allocations, expenses: [], transfers: [], linkedTransferIds: [], deposits: false, routed: null } as never);
    expect(owed.map((i) => [i.fromFundId, i.toFundId, i.owedCents])).toEqual([["op", "res", 10667]]);
    expect(balanceOf([])).toEqual({ op: 426.66, res: 106.67 });

    const swept = {
      id: "x1", from_fund: "op", to_fund: "res", amount: 106.67, status: "done", date: "2026-12-09", source: "manual", kind: "bank_move",
      from_account: "chk", to_account: "sav", reason: "Reserve's share of 1 payment since Dec 1. Moved at the bank Dec 9.",
    };
    expect(balanceOf([swept])).toEqual({ op: 426.66, res: 106.67 });
    const after = sweepSuggestions({ loans: [], operatingFundId: "op", funds, accounts, allocations, expenses: [], transfers: [swept], linkedTransferIds: ["x1"], deposits: false, routed: null } as never);
    expect(after.filter((i) => !i.waiting && i.owedCents > 0)).toEqual([]);
  });
});

describe("isBankMove: the row says so", () => {
  it("only its kind; the reason and who recorded it say nothing; a row with none is a fund move", () => {
    expect(isBankMove({ kind: "bank_move" })).toBe(true);
    expect(isBankMove({ kind: "fund_move" })).toBe(false);
    expect(isBankMove({ source: "manual", reason: "Reserve's share of 1 payment. Moved at the bank Dec 9." } as never)).toBe(false);
  });
});

describe("a transfer counts once, as a fund move or a bank move", () => {
  const due = (transfers: any[]) => dueBetweenFunds({ loans: [], operatingFundId: "op", accounts, allocations, transfers });
  it.each([
    ["entered by hand", { source: "manual", from_account: null, to_account: null }],
    ["a matched bank pair", { source: "bank_pair", from_account: "chk", to_account: "sav" }],
  ])("%s", (_name, how) => {
    const t = { from_fund: "op", to_fund: "res", amount: 106.67, status: "done", date: "2026-12-09", ...how };
    // Reserve's own share: the due is settled, the balances stay.
    expect(balanceOf([{ ...t, kind: "bank_move" }])).toEqual({ op: 426.66, res: 106.67 });
    expect(due([{ ...t, kind: "bank_move" }])).toEqual([]);
    // New money: the balances move, the due stays.
    expect(balanceOf([{ ...t, kind: "fund_move" }])).toEqual({ op: 319.99, res: 213.34 });
    expect(due([{ ...t, kind: "fund_move" }])).toEqual([{ from: "op", to: "res", amountCents: 10667 }]);
  });
});
