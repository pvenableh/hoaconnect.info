/**
 * The resident's charge detail page (/[slug]/payments/:id): what the receipt
 * says, how a payment's method reads, and how the one read splits into the
 * charge and its late fees.
 */
import { describe, it, expect } from "vitest";
import {
  chargeDetailFilter,
  chargeHome,
  chargeReceipt,
  isWaived,
  paymentMethodLabel,
  paymentReference,
  splitChargeAndFees,
  succeededPayments,
} from "#core/shared/billing/charge-detail";

const card = {
  id: "tx-card",
  amount: "250.00",
  status: "succeeded",
  date_created: "2026-12-02T15:00:00Z",
  stripe_payment_method: "card",
  last4: "4242",
  stripe_payment_intent_id: "pi_123",
  stripe_charge_id: "ch_456",
  receipt_url: "https://pay.stripe.com/receipts/ch_456",
};
const manual = {
  id: "abcdef12-3456",
  amount: 100,
  status: "succeeded",
  date_created: "2026-11-20T10:00:00Z",
  stripe_payment_intent_id: "manual_charge-1",
};

describe("paymentMethodLabel", () => {
  it("names a card or bank account with its last four", () => {
    expect(paymentMethodLabel(card)).toBe("Card ending 4242");
    expect(paymentMethodLabel({ id: "x", stripe_payment_method: "us_bank_account", last4: "6789" })).toBe("Bank account ending 6789");
    expect(paymentMethodLabel({ id: "x", stripe_payment_method: "card" })).toBe("Card");
  });
  it("says an offline payment was recorded by the community", () => {
    expect(paymentMethodLabel(manual)).toBe("Recorded by your community");
  });
  it("falls back to an online payment when Stripe sent no method", () => {
    expect(paymentMethodLabel({ id: "x", stripe_payment_intent_id: "pi_9" })).toBe("Online payment");
  });
});

describe("paymentReference", () => {
  it("quotes Stripe's charge id, else its intent id", () => {
    expect(paymentReference(card)).toBe("ch_456");
    expect(paymentReference({ id: "x", stripe_payment_intent_id: "pi_9" })).toBe("pi_9");
  });
  it("gives an offline payment a short HOA reference, not the internal intent id", () => {
    expect(paymentReference(manual)).toBe("HOA-ABCDEF12");
  });
});

describe("succeededPayments", () => {
  it("keeps only payments that went through, oldest first, and skips bare ids", () => {
    const failed = { ...card, id: "tx-failed", status: "failed" };
    const out = succeededPayments({ transactions: [card, failed, manual] as any });
    expect(out.map((p) => p.id)).toEqual(["abcdef12-3456", "tx-card"]);
    expect(succeededPayments({ transactions: ["tx-1", "tx-2"] })).toEqual([]);
    expect(succeededPayments({ transactions: null })).toEqual([]);
  });
});

describe("chargeReceipt", () => {
  it("is null until the charge is paid", () => {
    expect(chargeReceipt({ id: "c", status: "active", transactions: [card] })).toBeNull();
    expect(chargeReceipt({ id: "c", status: "partially_paid", transactions: [card] })).toBeNull();
    expect(chargeReceipt({ id: "c", status: "canceled" })).toBeNull();
  });

  it("reads a card payment: paid date, amount paid, method, Stripe reference and receipt", () => {
    const r = chargeReceipt({ id: "c", status: "paid", amount: "250.00", paid_at: "2026-12-02T15:00:01Z", transactions: [card] });
    expect(r).toEqual({
      paidOn: "2026-12-02T15:00:01Z",
      amount: 250,
      method: "Card ending 4242",
      reference: "ch_456",
      receiptUrl: "https://pay.stripe.com/receipts/ch_456",
    });
  });

  it("adds up a charge paid in parts and names each method once", () => {
    const second = { ...card, id: "tx-2", amount: 150, date_created: "2026-12-03T09:00:00Z", stripe_charge_id: "ch_789" };
    const r = chargeReceipt({ id: "c", status: "paid", amount: 250, transactions: [manual, card, second] as any });
    expect(r?.amount).toBe(500);
    expect(r?.method).toBe("Recorded by your community, Card ending 4242");
    expect(r?.reference).toBe("ch_789");
    expect(r?.paidOn).toBe("2026-12-03T09:00:00Z");
  });

  it("still gives a receipt for a paid charge with no payment on file", () => {
    const r = chargeReceipt({ id: "0f9e8d7c-aaaa", status: "paid", amount: "180", paid_at: "2026-10-01" });
    expect(r).toEqual({ paidOn: "2026-10-01", amount: 180, method: "Not recorded", reference: "HOA-0F9E8D7C", receiptUrl: null });
  });
});

describe("isWaived", () => {
  it("is a canceled charge with a waiver on it, nothing else", () => {
    expect(isWaived({ status: "canceled", waiver: "appr-1" })).toBe(true);
    expect(isWaived({ status: "canceled", waiver: null })).toBe(false);
    expect(isWaived({ status: "active", waiver: "appr-1" })).toBe(false);
  });
});

describe("splitChargeAndFees", () => {
  it("finds the charge and the late fees it drew, and ignores anything else", () => {
    const rows = [
      { id: "fee-1", request_type: "late_fee", source_id: "c" },
      { id: "c", request_type: "monthly_dues" },
      { id: "other", request_type: "late_fee", source_id: "someone-else" },
    ];
    const { charge, lateFees } = splitChargeAndFees(rows, "c");
    expect(charge?.id).toBe("c");
    expect(lateFees.map((f) => f.id)).toEqual(["fee-1"]);
  });
  it("has no charge when the read found none (not theirs, or gone)", () => {
    expect(splitChargeAndFees([], "c")).toEqual({ charge: null, lateFees: [] });
  });
});

describe("chargeDetailFilter", () => {
  it("narrows to the resident's own rows in this community, as the Pay list does", () => {
    const f = chargeDetailFilter("org-1", "mem-1", "c");
    expect(f._and).toContainEqual({ organization: { _eq: "org-1" } });
    expect(f._and).toContainEqual({ member: { _eq: "mem-1" } });
    expect(f._and).toContainEqual({ status: { _neq: "draft" } });
  });
});

describe("chargeHome", () => {
  it("names the charge's own unit first", () => {
    expect(chargeHome({ unit: { unit_number: "4B" }, member: { units: [{ is_primary_unit: true, unit_id: { unit_number: "9" } }] } })).toBe("Unit 4B");
  });
  it("falls back to the member's primary unit, then their only current one", () => {
    expect(
      chargeHome({ unit: null, member: { units: [{ unit_id: { unit_number: "1" } }, { is_primary_unit: true, unit_id: { unit_number: "104" } }] } })
    ).toBe("Unit 104");
    expect(chargeHome({ member: { units: [{ unit_id: { unit_number: "7" } }, { end_date: "2025-01-01", unit_id: { unit_number: "8" } }] } })).toBe("Unit 7");
  });
  it("says nothing rather than guess between several homes or from bare ids", () => {
    expect(chargeHome({ member: { units: [{ unit_id: { unit_number: "1" } }, { unit_id: { unit_number: "2" } }] } })).toBeNull();
    expect(chargeHome({ unit: "unit-id", member: "member-id" })).toBeNull();
    expect(chargeHome({})).toBeNull();
  });
});
