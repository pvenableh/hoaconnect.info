import { describe, expect, it } from "vitest";
import { balancesByMember, creditByMember, withBalances } from "#core/shared/money/member-balance";

describe("member balance from open charges", () => {
  const charges = [
    { member: "a", amount_remaining: "100.10" },
    { member: { id: "a" }, amount_remaining: 50.2 },
    { member: "b", amount_remaining: 0 },
    { member: null, amount_remaining: 40 },
  ];
  it("sums per member, ignoring zero and unassigned charges", () => {
    expect([...balancesByMember(charges)]).toEqual([["a", 150.3]]);
  });
  it("stamps every member, 0 when nothing is owed", () => {
    expect(withBalances([{ id: "a" }, { id: "b" }], charges).map((m) => m.outstanding_balance)).toEqual([150.3, 0]);
  });
});

describe("member balance less unapplied credit", () => {
  const charges = [{ member: "a", amount_remaining: "100.00" }];
  const allocations = [
    { member: "a", payment_request: null, kind: "credit", amount: "30.10" },
    { member: "b", payment_request: null, kind: "credit", amount: 12.5 },
    { member: "b", payment_request: null, kind: "credit_applied", amount: -2.5 },
    { member: "a", payment_request: "c1", kind: "payment", amount: 50 },
  ];
  it("credit per member in dollars", () => {
    expect([...creditByMember(allocations)]).toEqual([
      ["a", 30.1],
      ["b", 10],
    ]);
  });
  it("credit subtracts; a member with only credit reads negative", () => {
    expect(withBalances([{ id: "a" }, { id: "b" }, { id: "c" }], charges, allocations).map((m) => m.outstanding_balance)).toEqual([69.9, -10, 0]);
  });
});
