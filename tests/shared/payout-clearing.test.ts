/** Each payout clears to $0.00 (docs/spec-payments-desk.md §18.2, D-40; books rule 17). */
import { describe, expect, it } from "vitest";
import { clearPayout, clearingWords, type ClearingTx } from "#core/shared/billing/payout-clearing";

const tx = (over: Partial<ClearingTx> = {}): ClearingTx => ({
  id: "t1", status: "succeeded", amount: "403.00", net_amount: null, stripe_fee: "3.00", platform_fee: "0.00",
  stripe_charge_id: "ch_1", stripe_payment_intent_id: "pi_1", payout: "po", ...over,
});
const item = (type: string, cents: number, extra: Record<string, unknown> = {}) => ({ type, amount: cents / 100, cents, ref: "x", bt: "txn", ...extra });
const payout = (amount: string, items: unknown[] = [], id = "po") => ({ id, amount, items }) as any;

describe("clearPayout", () => {
  it("a direct charge clears after Stripe's fee", () => {
    expect(clearPayout(payout("400.00"), [tx()])).toMatchObject({ ok: true, expectedCents: 40000, gapCents: 0 });
  });

  it("takes the platform fee off too, apart from Stripe's", () => {
    expect(clearPayout(payout("399.00"), [tx({ platform_fee: "1.00" })]).ok).toBe(true);
    // A stripe_fee that already included the platform's would leave a gap.
    expect(clearPayout(payout("399.00"), [tx({ platform_fee: "1.00", stripe_fee: "4.00" })])).toMatchObject({ ok: false, gapCents: 100 });
  });

  it("a legacy destination charge keeps only the platform fee off", () => {
    const items = [item("destination_payment", 0, { ref: "t1" })];
    expect(clearPayout(payout("402.00", items), [tx({ platform_fee: "1.00" })]).ok).toBe(true);
  });

  it("names a gap", () => {
    const c = clearPayout(payout("399.20"), [tx()]);
    expect(c).toMatchObject({ ok: false, gapCents: -80 });
    expect(clearingWords(c)).toBe("our books say $400.00, Stripe paid $399.20 (−$0.80)");
  });

  it("a partial refund and its application-fee refund in a later payout", () => {
    const given = tx({ net_amount: "303.00", payout: "earlier" });
    const later = payout("-99.75", [item("refund", -10000, { ref: "re_1", charge: "ch_1" }), item("application_fee_refund", 25)], "later");
    expect(clearPayout(later, [given]).ok).toBe(true);
    // Stripe gave back more than our books did.
    const over = clearPayout(payout("-150.00", [item("refund", -15000, { ref: "re_1", charge: "ch_1" })], "later"), [given]);
    expect(over.ok).toBe(false);
    expect(over.problems[0]).toContain("$150.00");
  });

  it("an ACH return, booked or not", () => {
    const items = [item("payment_failure_refund", -40300, { ref: "re_2", charge: "ch_1" })];
    expect(clearPayout(payout("-3.00", items), [tx({ status: "failed", net_amount: "0.00" })]).ok).toBe(true);
    expect(clearPayout(payout("-3.00", items), [tx()]).ok).toBe(false);
  });

  it("a refund matched by its booked reference when we lack the charge", () => {
    const items = [item("refund", -500, { ref: "re_9" })];
    expect(clearPayout(payout("-5.00", items), []).ok).toBe(false);
    expect(clearPayout(payout("-5.00", items), [], new Set(["refund:re_9"])).ok).toBe(true);
  });

  it("counts a dispute and an adjustment as Stripe lists them", () => {
    const items = [item("adjustment", -41800, { ref: "dp_1" })];
    expect(clearPayout(payout("-18.00", items), [tx()]).ok).toBe(true);
  });

  it("leaves a payment we could not name as the gap", () => {
    const c = clearPayout(payout("450.00", [item("unbooked_payment", 5000, { ref: "py_x" })]), [tx()]);
    expect(c).toMatchObject({ ok: false, gapCents: 5000 });
  });
});
