import { describe, it, expect } from "vitest";
import { chargeIdsOfTransaction, chargesOnTheirWay } from "#core/shared/billing/pending-payments";

describe("chargesOnTheirWay", () => {
  it("collects the charges named by pending payments only: charge_ids first, else the one payment_request", () => {
    const out = chargesOnTheirWay([
      { status: "pending", payment_request: "a", metadata: { charge_ids: "b, c" } },
      { status: "pending", payment_request: { id: "d" }, metadata: null },
      { status: "pending", metadata: { payment_request_id: "e" } },
      { status: "succeeded", payment_request: "x", metadata: { charge_ids: "y" } },
      { status: "failed", payment_request: "z" },
    ]);
    expect([...out].sort()).toEqual(["b", "c", "d", "e"]);
  });

  it("a payment naming nothing names nothing", () => {
    expect(chargeIdsOfTransaction({ status: "pending", metadata: {} })).toEqual([]);
  });
});
