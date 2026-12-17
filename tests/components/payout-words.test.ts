/** The Payouts tab's words (docs/spec-payout-clarity.md §5.1). */
import { describe, expect, it } from "vitest";
import { payoutMetaWords, withStripeNowWords, type Payout, type PayoutHeld } from "~/components/Bank/payouts";

const held = (h: Partial<PayoutHeld> = {}): PayoutHeld => ({ withStripeNow: 0, readyToSend: 0, notYetReleased: 0, readyBy: null, onItsWay: [], ...h });
const way = (amount: number, accountName: string, arrivalDate = "2026-12-18") => ({ amount, accountName, arrivalDate });

describe("With Stripe now", () => {
  it("reads all three parts", () => {
    expect(
      withStripeNowWords(held({ withStripeNow: 5412.4, readyToSend: 1200, notYetReleased: 800, readyBy: "2026-12-19", onItsWay: [way(3412.4, "Operating ••1234")] })),
    ).toBe("With Stripe now $5,412.40. $1,200.00 is ready to send, $800.00 is ready by Dec 19, 2026, and $3,412.40 is on its way to Operating ••1234, arriving Dec 18, 2026.");
  });

  it("leaves out empty parts and names two accounts, then counts three", () => {
    const two = [way(100, "Operating ••1234", "2026-12-19"), way(50, "Reserve ••5678")];
    expect(withStripeNowWords(held({ withStripeNow: 150, onItsWay: two }))).toBe(
      "With Stripe now $150.00. $150.00 is on its way to Operating ••1234 and Reserve ••5678, arriving Dec 18, 2026.",
    );
    expect(withStripeNowWords(held({ withStripeNow: 175, onItsWay: [...two, way(25, "Roof ••9999")] }))).toContain("to 3 accounts, arriving Dec 18, 2026.");
  });

  it("says when there is nothing, and when Stripe is owed", () => {
    expect(withStripeNowWords(held())).toBe("Nothing is with Stripe now.");
    expect(withStripeNowWords(held({ withStripeNow: -45, readyToSend: -45 }))).toBe("Stripe is owed $45.00 for a refund or dispute; it comes out of the next payments.");
  });
});

describe("a payout row", () => {
  const p = (extra: Partial<Payout>): Payout => ({
    id: "po", stripePayoutId: "po_1", amount: 4172.4, status: "paid", arrivalDate: "2026-12-17", automatic: true,
    accountName: "Operating ••1234", failureMessage: null, itemsRead: true, matched: null, candidates: [], ...extra,
  });

  it("reads as a sum once itemised", () => {
    expect(payoutMetaWords(p({ sum: { payments: 14, gross: 4300, fees: 87.6, refunds: -40, other: 0 } }))).toBe(
      "Dec 17, 2026 · 14 payments $4,300.00, fees $87.60, refunds $40.00 · Operating ••1234 · Paid",
    );
  });

  it("keeps the old line before then", () => {
    expect(payoutMetaWords(p({ sum: null }))).toBe("Dec 17, 2026 · Operating ••1234 · Paid");
  });
});
