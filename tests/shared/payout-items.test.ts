import { describe, it, expect } from "vitest";
import {
  arrivalDayOf,
  nextPayoutStatus,
  payoutFieldsOf,
  payoutListingProblems,
  payoutMakeup,
  splitPayoutListing,
  type BalanceTxnLike,
} from "#core/shared/billing/payout-items";

const PO = "po_1";
// A $403.00 card payment (fee $12.69 incl. the application fee), a $200 bank
// debit (fee $1.60), a $50 refund, and the payout's own line.
const listing: BalanceTxnLike[] = [
  { id: "txn_c", type: "charge", amount: 40300, fee: 1269, net: 39031, source: { id: "ch_1", payment_intent: "pi_1" } },
  { id: "txn_p", type: "payment", amount: 20000, fee: 160, net: 19840, source: { id: "py_1", payment_intent: "pi_2" } },
  { id: "txn_r", type: "refund", amount: -5000, fee: 0, net: -5000, source: "re_1" },
  { id: "txn_po", type: "payout", amount: -53871, fee: 0, net: -53871, source: PO },
];

describe("payoutFieldsOf", () => {
  it("stores dollars, the arrival day, automatic, last4 when expanded, livemode", () => {
    expect(
      payoutFieldsOf({ id: PO, amount: 53871, status: "in_transit", arrival_date: 1765843200, automatic: true, livemode: false, destination: { id: "ba_1", last4: "6789" } }, "acct_1"),
    ).toEqual({
      stripe_payout_id: PO,
      stripe_account: "acct_1",
      amount: 538.71,
      status: "in_transit",
      arrival_date: "2025-12-16",
      automatic: true,
      destination_last4: "6789",
      failure_message: null,
      livemode: false,
    });
  });
  it("keeps the failure; a manual payout is not automatic", () => {
    const f = payoutFieldsOf({ id: PO, amount: 100, status: "failed", automatic: false, failure_message: "No such account", destination: "ba_1" }, "acct_1");
    expect(f).toMatchObject({ status: "failed", automatic: false, failure_message: "No such account", destination_last4: null });
  });
  it("arrivalDayOf: null without a time", () => {
    expect(arrivalDayOf(null)).toBeNull();
  });
});

describe("nextPayoutStatus", () => {
  it("never steps back: a late payout.created after paid keeps paid", () => {
    expect(nextPayoutStatus("paid", "pending")).toBe("paid");
    expect(nextPayoutStatus("in_transit", "paid")).toBe("paid");
    expect(nextPayoutStatus(null, "pending")).toBe("pending");
  });
  it("a paid payout can still fail", () => {
    expect(nextPayoutStatus("paid", "failed")).toBe("failed");
  });
});

describe("splitPayoutListing", () => {
  it("payments by ch_ and py_, other lines as items, the payout's own line out", () => {
    const { payments, items } = splitPayoutListing(PO, listing);
    expect(payments.map((p) => [p.source, p.paymentIntent, p.netCents])).toEqual([
      ["ch_1", "pi_1", 39031],
      ["py_1", "pi_2", 19840],
    ]);
    expect(items).toEqual([{ type: "refund", amount: -50, cents: -5000, ref: "re_1", bt: "txn_r" }]);
  });
  it("a legacy destination py_ carries its transfer to follow", () => {
    const { payments } = splitPayoutListing(PO, [{ id: "t", type: "payment", amount: 1000, fee: 0, net: 1000, source: { id: "py_9", payment_intent: null, source_transfer: "tr_9" } }]);
    expect(payments[0]).toMatchObject({ source: "py_9", paymentIntent: null, transfer: "tr_9" });
  });
  it("a line listed twice counts once", () => {
    const { items } = splitPayoutListing(PO, [listing[2]!, listing[2]!]);
    expect(items).toHaveLength(1);
  });
});

describe("payoutMakeup", () => {
  it("gross and fees over named payments; an unbooked payment joins the items as other; sums to the payout", () => {
    const { payments, items } = splitPayoutListing(PO, listing);
    const m = payoutMakeup([payments[0]!], [payments[1]!], items);
    expect(m).toMatchObject({ gross: 403, fees: 12.69, refunds: -50, other: 198.4 });
    expect(m.items.map((i) => i.type)).toEqual(["refund", "unbooked_payment"]);
    const total = Math.round((m.gross - m.fees + m.refunds + m.other) * 100);
    expect(total).toBe(53871);
  });
});

describe("payoutListingProblems (books rule 14)", () => {
  const whole = {
    id: "p1",
    stripe_payout_id: PO,
    amount: "538.71",
    automatic: true,
    items_read_at: "2026-12-12T00:00:00Z",
    gross: "603.00",
    fees: "14.29",
    refunds: "-50.00",
    other: "0.00",
    items: [{ type: "refund", amount: -50, cents: -5000, ref: "re_1", bt: "txn_r" }],
  };
  it("a whole listing passes; unread and manual payouts are not checked", () => {
    expect(payoutListingProblems([whole, { id: "p2", automatic: true, items_read_at: null, amount: 9 }, { id: "p3", automatic: false, items_read_at: "x", amount: 9 }])).toEqual({
      checked: 1,
      problems: [],
    });
  });
  it("names a payout whose listing does not add up", () => {
    const { problems } = payoutListingProblems([{ ...whole, amount: "539.51" }]);
    expect(problems[0]!.message).toContain(`Payout ${PO}: payments $588.71 + other items −$50.00 ≠ the payout's $539.51`);
  });
  it("names refunds and other that disagree with the items", () => {
    const { problems } = payoutListingProblems([{ ...whole, refunds: "0.00", other: "-50.00", items: [] , gross: "553.00", fees: "14.29"}]);
    expect(problems.map((p) => p.message)).toEqual([expect.stringContaining("refunds $0.00 + other −$50.00 ≠ its items $0.00")]);
  });
  it("names a balance transaction in two payouts", () => {
    const { problems } = payoutListingProblems([whole, { ...whole, id: "p9", stripe_payout_id: "po_9" }]);
    expect(problems).toEqual([{ payoutId: "p9", message: "Payout po_9: txn_r is also in another payout" }]);
  });
});
