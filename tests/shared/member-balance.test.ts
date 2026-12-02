import { describe, expect, it } from "vitest";
import { balancesByMember, withBalances } from "#core/shared/money/member-balance";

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
