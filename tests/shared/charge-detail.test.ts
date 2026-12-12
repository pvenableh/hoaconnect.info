/**
 * The resident's charge detail page (/[slug]/payments/:id): what the receipt
 * says, how a payment's method reads, and how the one read splits into the
 * charge and its late fees.
 */
import { describe, it, expect } from "vitest";
import {
  approvalView,
  chargeDetailFilter,
  chargeFundName,
  chargeHome,
  chargeIdsOf,
  chargeReceipt,
  isWaived,
  parseChargeIds,
  paymentMethodLabel,
  paymentReference,
  paymentsCovering,
  paymentsFromAllocations,
  splitChargeAndFees,
  waiverNote,
  STRIPE_METADATA_VALUE_MAX,
  bookedMetadata,
  chargeIdsFromMetadata,
  chargeIdsMetadata,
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
  it("names an offline payment's method, reference and day received (Phase 3 fields)", () => {
    const offline = { id: "tx-off", stripe_payment_intent_id: "offline_00000000-0000-4000-8000-000000000001" };
    expect(paymentMethodLabel({ ...offline, method: "check", reference: "1042", received_on: "2026-12-02" })).toBe("Check 1042, received Dec 2, 2026");
    expect(paymentMethodLabel({ ...offline, method: "cash", received_on: "2026-12-02" })).toBe("Cash, received Dec 2, 2026");
    expect(paymentMethodLabel({ ...offline, method: "ach", reference: "T-77" })).toBe("Bank transfer (ACH) T-77");
    expect(paymentMethodLabel({ ...offline, method: "other", reference: "88" })).toBe("Payment 88");
    expect(paymentMethodLabel({ ...offline, method: "other" })).toBe("Payment outside the app");
    // Before the schema: the prefix alone says offline.
    expect(paymentMethodLabel(offline)).toBe("Recorded by your community");
    // A method on a row with no offline prefix still reads offline.
    expect(paymentMethodLabel({ id: "x", method: "check", reference: "9" })).toBe("Check 9");
    expect(paymentMethodLabel({ id: "x", method: "online", stripe_payment_method: "card", last4: "1" })).toBe("Card ending 1");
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
    expect(paymentReference({ id: "abcdef99-1", stripe_payment_intent_id: "offline_00000000-0000-4000-8000-000000000001" })).toBe("HOA-ABCDEF99");
  });
  it("quotes the check or confirmation number the recorder wrote", () => {
    expect(paymentReference({ id: "abcdef99-1", stripe_payment_intent_id: "offline_x", method: "check", reference: " 1042 " })).toBe("1042");
  });
});

describe("which charges a payment pays", () => {
  it("reads charge_ids as the webhook does", () => {
    expect(parseChargeIds(" a, b ,a,,")).toEqual(["a", "b"]);
    expect(parseChargeIds(undefined)).toEqual([]);
  });
  it("joins the linked charge, payment_request_id and charge_ids, from an object or a JSON string", () => {
    expect(chargeIdsOf({ id: "t", payment_request: "c-1", metadata: { charge_ids: "c-1,c-2" } })).toEqual(["c-1", "c-2"]);
    expect(chargeIdsOf({ id: "t", payment_request: { id: "c-1" }, metadata: '{"payment_request_id":"c-1"}' })).toEqual(["c-1"]);
    expect(chargeIdsOf({ id: "t", metadata: "not json" })).toEqual([]);
  });
});

describe("paymentsCovering", () => {
  const auto = { ...card, id: "t-auto", amount: "500.00", payment_request: "c-1", metadata: { charge_ids: "c-1,c-2" } };
  it("finds a payment by any charge it covers, oldest first, only those that went through", () => {
    const failed = { ...card, id: "tx-failed", status: "failed", payment_request: "c-2" };
    const own = { ...manual, payment_request: "c-2" };
    const out = paymentsCovering([auto, failed, own], "c-2");
    expect(out.map((p) => p.id)).toEqual(["abcdef12-3456", "t-auto"]);
    expect(out.map((p) => p.covers)).toEqual([1, 2]);
  });
  it("leaves the links and metadata behind", () => {
    const [p] = paymentsCovering([auto], "c-1");
    expect(p).not.toHaveProperty("metadata");
    expect(p).not.toHaveProperty("payment_request");
  });
  it("ignores another charge's payment", () => {
    expect(paymentsCovering([auto], "c-3")).toEqual([]);
  });
});

describe("paymentsFromAllocations", () => {
  const auto = { ...card, id: "t-auto", amount: "500.00" };
  const failed = { ...card, id: "tx-failed", status: "failed" };
  const own = { ...manual, amount: "300.00" };
  const rows = [
    { kind: "payment", payment_request: "c-1", amount: "250.00", transaction: auto },
    { kind: "payment", payment_request: { id: "c-2" }, amount: "250.00", transaction: auto },
    { kind: "payment", payment_request: "c-2", amount: "250.00", transaction: failed },
    { kind: "payment", payment_request: "c-2", amount: "250.00", transaction: own },
    { kind: "credit", payment_request: null, amount: "50.00", transaction: own },
    { kind: "payment", payment_request: "c-2", amount: "1.00", transaction: "tx-unexpanded" },
  ];
  it("finds the payments with a row on this charge, oldest first, only those that went through", () => {
    const out = paymentsFromAllocations(rows, "c-2");
    expect(out.map((p) => p.id)).toEqual(["abcdef12-3456", "t-auto"]);
    // Covers counts charges paid, not the credit row.
    expect(out.map((p) => p.covers)).toEqual([1, 2]);
    expect(out.map((p) => p.applied)).toEqual([250, 250]);
  });
  it("nets a refund off what the charge took", () => {
    const refunded = [...rows, { kind: "refund", payment_request: "c-2", amount: "-100.00", transaction: auto }];
    expect(paymentsFromAllocations(refunded, "c-2").find((p) => p.id === "t-auto")?.applied).toBe(150);
  });
  it("leaves the transaction's links and metadata behind, and ignores another charge", () => {
    const linked = { ...auto, payment_request: "c-1", metadata: { charge_ids: "c-1,c-2" } };
    const [p] = paymentsFromAllocations([{ kind: "payment", payment_request: "c-1", amount: 250, transaction: linked as any }], "c-1");
    expect(p).not.toHaveProperty("metadata");
    expect(p).not.toHaveProperty("payment_request");
    expect(paymentsFromAllocations(rows, "c-3")).toEqual([]);
  });
});

describe("chargeFundName", () => {
  it("is the charge's own fund, else Operating, else nothing", () => {
    expect(chargeFundName({ fund: { name: "Roof Reserve" } }, { name: "Operating" })).toBe("Roof Reserve");
    expect(chargeFundName({ fund: null }, { name: "Operating" })).toBe("Operating");
    expect(chargeFundName({ fund: "f-unexpanded" }, null)).toBeNull();
  });
});

describe("chargeReceipt", () => {
  it("is null until the charge is paid", () => {
    expect(chargeReceipt({ id: "c", status: "active" }, [card])).toBeNull();
    expect(chargeReceipt({ id: "c", status: "partially_paid" }, [card])).toBeNull();
    expect(chargeReceipt({ id: "c", status: "canceled" }, [])).toBeNull();
  });

  it("reads a card payment: paid date, amount paid, method, Stripe reference and receipt", () => {
    const r = chargeReceipt({ id: "c", status: "paid", amount: "250.00", paid_at: "2026-12-02T15:00:01Z" }, [card]);
    expect(r).toEqual({
      paidOn: "2026-12-02T15:00:01Z",
      amount: 250,
      method: "Card ending 4242",
      reference: "ch_456",
      receiptUrl: "https://pay.stripe.com/receipts/ch_456",
      paidBy: null,
    });
  });

  it("adds up a charge paid in parts and names each method once", () => {
    const second = { ...card, id: "tx-2", amount: 150, date_created: "2026-12-03T09:00:00Z", stripe_charge_id: "ch_789" };
    const r = chargeReceipt({ id: "c", status: "paid", amount: 250 }, [manual, card, second]);
    expect(r?.amount).toBe(500);
    expect(r?.method).toBe("Recorded by your community, Card ending 4242");
    expect(r?.reference).toBe("ch_789");
    expect(r?.paidOn).toBe("2026-12-03T09:00:00Z");
  });

  it("still gives a receipt for a paid charge with no payment on file", () => {
    const r = chargeReceipt({ id: "0f9e8d7c-aaaa", status: "paid", amount: "180", paid_at: "2026-10-01" }, []);
    expect(r).toEqual({ paidOn: "2026-10-01", amount: 180, method: "Not recorded", reference: "HOA-0F9E8D7C", receiptUrl: null, paidBy: null });
  });

  it("shows what this charge took when the allocations say, never the overpayment's credit", () => {
    const over = { ...card, amount: "300.00", covers: 1, applied: 250 };
    expect(chargeReceipt({ id: "c", status: "paid", amount: "250.00" }, [over])?.amount).toBe(250);
  });

  it("shows this charge's share of a payment that covered several", () => {
    const auto = { ...card, amount: "500.00", covers: 2 };
    const r = chargeReceipt({ id: "c", status: "paid", amount: "250.00", amount_paid: "250.00" }, [auto]);
    expect(r).toMatchObject({ amount: 250, method: "Card ending 4242", reference: "ch_456" });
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
    const f = chargeDetailFilter("org-1", "u-1", "c");
    expect(f._and).toContainEqual({ organization: { _eq: "org-1" } });
    expect(f._and).toContainEqual({ member: { user: { _eq: "u-1" } } });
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

describe("approvalView", () => {
  it("keeps kind, state, amount and decided date, and nothing else", () => {
    const row = { charge: { id: "c" }, kind: "waive", state: "approved", amount: "40.00", decided_at: "2026-11-21", reason: "Hardship", requested_by: "u-1" } as any;
    expect(approvalView(row)).toEqual({ charge: "c", kind: "waive", state: "approved", amount: 40, decided_at: "2026-11-21" });
  });
  it("drops superseded rounds and kinds that are not about a charge", () => {
    expect(approvalView({ charge: "c", kind: "waive", state: "superseded" })).toBeNull();
    expect(approvalView({ charge: "c", kind: "spend", state: "approved" })).toBeNull();
    expect(approvalView({ charge: null, kind: "waive", state: "pending" })).toBeNull();
  });
});

describe("waiverNote", () => {
  const a = (over: Record<string, any>) => ({ charge: "c", kind: "waive" as const, state: "approved", amount: null, decided_at: null, ...over });
  it("says an open waiver or move awaits the board", () => {
    expect(waiverNote({ id: "c", status: "overdue" }, [a({ state: "pending" })])).toBe("Waiver requested · awaiting the board");
    expect(waiverNote({ id: "c", status: "overdue" }, [a({ state: "cannot_approve" })])).toBe("Waiver requested · awaiting the board");
    expect(waiverNote({ id: "c", status: "active" }, [a({ kind: "move", state: "pending" })])).toBe("A move to another home is awaiting the board");
  });
  it("says what an approved partial waiver took off", () => {
    expect(waiverNote({ id: "c", status: "active" }, [a({ amount: 50 }), a({ amount: 12.5 })])).toBe("$62.50 waived");
  });
  it("says a full waiver waived it", () => {
    expect(waiverNote({ id: "c", status: "canceled", waiver: "w" }, [a({})])).toBe("Waived by the board");
    expect(waiverNote({ id: "c", status: "canceled" }, [a({})])).toBe("Waived by the board");
  });
  it("says nothing for a declined one, or another charge's", () => {
    expect(waiverNote({ id: "c", status: "overdue" }, [a({ state: "rejected" })])).toBeNull();
    expect(waiverNote({ id: "c", status: "overdue" }, [a({ charge: "other", state: "pending" })])).toBeNull();
  });
});

// Stripe caps a metadata value at 500 characters (found in 2.1).
describe("charge ids across Stripe metadata keys", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `${String(i).padStart(8, "0")}-cccc-4ccc-8ccc-cccccccccccc`);
  it("one key while it fits (13 ids), then charge_ids_2…, each at most 500 characters", () => {
    expect(Object.keys(chargeIdsMetadata(ids(13)))).toEqual(["charge_ids"]);
    const md = chargeIdsMetadata(ids(100));
    expect(Object.keys(md)).toEqual(["charge_ids", "charge_ids_2", "charge_ids_3", "charge_ids_4", "charge_ids_5", "charge_ids_6", "charge_ids_7", "charge_ids_8"]);
    for (const v of Object.values(md)) expect(v.length).toBeLessThanOrEqual(STRIPE_METADATA_VALUE_MAX);
  });
  it("reads them back in order, each once, past key 9", () => {
    expect(chargeIdsFromMetadata(chargeIdsMetadata(ids(100)))).toEqual(ids(100));
    expect(chargeIdsFromMetadata({ charge_ids_10: "j", charge_ids: "a,b", charge_ids_2: "b,c", other: "x" })).toEqual(["a", "b", "c", "j"]);
    expect(chargeIdsFromMetadata({ charge_ids: "" })).toEqual([]);
  });
  it("the transaction row keeps one joined charge_ids", () => {
    expect(bookedMetadata({ organization_id: "o", ...chargeIdsMetadata(ids(20)) })).toEqual({ organization_id: "o", charge_ids: ids(20).join(",") });
  });
});
