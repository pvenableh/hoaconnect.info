/**
 * A routed payout names the account it went to (6.5's walk): the last-4 guess
 * behind `stripe_payouts.bank_account` cannot tell two banks ending alike
 * apart, so Reserve's payout read "Walk checking ••6789" (Operating's feed
 * account) on payments-test.
 */
import { describe, it, expect } from "vitest";
import { payoutOut } from "#core/server/utils/payout-view";

const read = {
  accounts: [{ id: "bank-op", name: "Walk checking", mask: "6789", status: "active", receives_payments: true }],
  funds: [{ id: "f-res", name: "Reserve" }],
  payoutAccounts: [
    { id: "pa-op", last4: "6789", bank_name: "STRIPE TEST BANK", bank_account: "bank-op", is_default: true, date_created: "2026-12-01T10:00:00Z" },
    { id: "pa-res", last4: "6789", bank_name: "STRIPE TEST BANK", bank_account: null, is_default: false, date_created: "2026-12-14T10:00:00Z" },
  ],
  open: [],
  matched: [],
};
const payout = (over: Record<string, unknown>) => ({
  id: "po-row", stripe_payout_id: "po_1", amount: 200, status: "paid", automatic: false, destination_last4: "6789", bank_account: "bank-op", ...over,
});

describe("a routed payout's account name", () => {
  it("is the payout account it went to, not the feed account the last 4 guessed", () => {
    const res = payoutOut(payout({ route_key: "route:o:2026-12-14:pa-res", payout_account: "pa-res", route_lines: [{ fund: "f-res", cents: 20000 }] }), read);
    expect(res.accountName).toBe("Bank account ••6789 · added Dec 14");
    expect(res.lines).toEqual([{ fundId: "f-res", name: "Reserve", amount: 200 }]);
  });

  it("uses the feed account the payout account is linked to", () => {
    const res = payoutOut(payout({ route_key: "route:o:2026-12-14:pa-op", payout_account: "pa-op", route_lines: [] }), read);
    expect(res.accountName).toMatch(/Walk checking/);
  });

  it("an automatic payout keeps the feed account", () => {
    expect(payoutOut(payout({ automatic: true }), read).accountName).toMatch(/Walk checking/);
  });
});
