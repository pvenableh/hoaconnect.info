import { describe, expect, it } from "vitest";
import {
  METHOD_LABELS,
  describePaidCharges,
  OFFLINE_METHODS,
  isOfflinePayment,
  methodOf,
  offlineIntentId,
  validateOfflinePayment,
} from "#core/shared/receivables/record";
import { buildPaymentRecordedEntry, buildPaymentRefundedEntry } from "#core/shared/ledger/entries";

const TODAY = "2026-12-04";
const ok = { amount: "350.00", method: "check", receivedOn: "2026-12-02", reference: "1042", today: TODAY };

describe("validateOfflinePayment", () => {
  it("accepts a check and returns cents", () => {
    expect(validateOfflinePayment(ok)).toEqual({ ok: true, amountCents: 35000, method: "check", receivedOn: "2026-12-02", reference: "1042" });
  });

  it("takes a number, commas, and one decimal", () => {
    expect(validateOfflinePayment({ ...ok, amount: 12.5 })).toMatchObject({ ok: true, amountCents: 1250 });
    expect(validateOfflinePayment({ ...ok, amount: "1,200.1" })).toMatchObject({ ok: true, amountCents: 120010 });
    expect(validateOfflinePayment({ ...ok, amount: 0.1 + 0.2 })).toMatchObject({ ok: true, amountCents: 30 });
  });

  it("refuses zero, negative, three decimals and text", () => {
    for (const amount of [0, "0", -5, "-5", "10.001", 10.001, "ten", "", null, Number.NaN]) {
      expect(validateOfflinePayment({ ...ok, amount }).ok, String(amount)).toBe(false);
    }
  });

  it("refuses an amount the column cannot hold", () => {
    expect(validateOfflinePayment({ ...ok, amount: "100000000000" })).toEqual({ ok: false, error: "That amount is too large." });
  });

  it("knows every offline method and refuses online and unknown ones", () => {
    for (const method of OFFLINE_METHODS) expect(validateOfflinePayment({ ...ok, method }).ok).toBe(true);
    expect(validateOfflinePayment({ ...ok, method: "online" }).ok).toBe(false);
    expect(validateOfflinePayment({ ...ok, method: "bitcoin" }).ok).toBe(false);
    expect(validateOfflinePayment({ ...ok, method: undefined }).ok).toBe(false);
  });

  it("takes today, refuses tomorrow and days that do not exist", () => {
    expect(validateOfflinePayment({ ...ok, receivedOn: TODAY }).ok).toBe(true);
    expect(validateOfflinePayment({ ...ok, receivedOn: "2026-12-05" })).toEqual({ ok: false, error: "The day received cannot be in the future." });
    expect(validateOfflinePayment({ ...ok, receivedOn: "2026-02-30" }).ok).toBe(false);
    expect(validateOfflinePayment({ ...ok, receivedOn: "12/02/2026" }).ok).toBe(false);
    expect(validateOfflinePayment({ ...ok, receivedOn: null }).ok).toBe(false);
  });

  it("keeps the reference optional, trimmed, and at most 80 characters", () => {
    expect(validateOfflinePayment({ ...ok, reference: undefined })).toMatchObject({ ok: true, reference: null });
    expect(validateOfflinePayment({ ...ok, reference: "  1042 " })).toMatchObject({ ok: true, reference: "1042" });
    expect(validateOfflinePayment({ ...ok, reference: "x".repeat(80) }).ok).toBe(true);
    expect(validateOfflinePayment({ ...ok, reference: "x".repeat(81) }).ok).toBe(false);
    expect(validateOfflinePayment({ ...ok, reference: 1042 }).ok).toBe(false);
  });
});

describe("offlineIntentId", () => {
  it("prefixes a UUID, lower-cased", () => {
    expect(offlineIntentId("3F2504E0-4F89-11D3-9A0C-0305E82C3301")).toBe("offline_3f2504e0-4f89-11d3-9a0c-0305e82c3301");
  });

  it("rejects anything that is not a UUID", () => {
    for (const key of ["", "abc", "manual_123", "3f2504e0-4f89-11d3-9a0c-0305e82c330", "3f2504e0-4f89-11d3-9a0c-0305e82c3301; drop"]) {
      expect(() => offlineIntentId(key)).toThrow(/UUID/);
    }
  });
});

describe("isOfflinePayment and methodOf", () => {
  it("reads a new row by its method", () => {
    expect(isOfflinePayment({ method: "check", stripe_payment_intent_id: "offline_x" })).toBe(true);
    expect(isOfflinePayment({ method: "cash" })).toBe(true);
    expect(methodOf({ method: "wire" })).toBe("wire");
  });

  it("reads an old Mark paid row by its manual_ prefix", () => {
    expect(isOfflinePayment({ method: null, stripe_payment_intent_id: "manual_charge-1" })).toBe(true);
    expect(isOfflinePayment({ stripe_payment_intent_id: "offline_abc" })).toBe(true);
    expect(methodOf({ stripe_payment_intent_id: "manual_charge-1" })).toBe("other");
  });

  it("reads Stripe rows (null or online method) as online", () => {
    expect(isOfflinePayment({ method: null, stripe_payment_intent_id: "pi_123" })).toBe(false);
    expect(isOfflinePayment({ method: "online", stripe_payment_intent_id: "pi_123" })).toBe(false);
    expect(isOfflinePayment({})).toBe(false);
    expect(methodOf({ stripe_payment_intent_id: "pi_123" })).toBe("online");
  });

  it("labels every method", () => {
    expect(METHOD_LABELS.check).toBe("Check");
    for (const m of OFFLINE_METHODS) expect(METHOD_LABELS[m]).toBeTruthy();
  });
});

describe("payment ledger entries for offline payments", () => {
  const actor = { userId: "u-1", name: "Ada Admin", email: "ada@example.com" };
  const payment = {
    transactionId: "t-1",
    memberId: "m-2",
    memberName: "Nina Alvarez",
    amount: 350,
    method: "check",
    reference: "1042",
    receivedOn: "2026-12-02",
    deposit: "dep-1",
  };
  const base = { organizationId: "org-1", organizationName: "Oak Court HOA", actor, occurredAt: "2026-12-04T15:00:00.000Z" };

  it("says how, how much, from whom and when, and carries the new fields", () => {
    const e = buildPaymentRecordedEntry({ ...base, payment, status: "succeeded", source: "manual" })!;
    expect(e.summary).toBe("Check 1042 for $350.00 from Nina Alvarez, received Dec 2, 2026.");
    expect(e.visibility).toBe("board");
    expect(e.payload).toMatchObject({ source: "manual", method: "check", reference: "1042", received_on: "2026-12-02", deposit: "dep-1" });
  });

  it("keeps the old sentence for a Mark paid row with no offline method", () => {
    const e = buildPaymentRecordedEntry({ ...base, payment: { ...payment, method: "offline", receivedOn: null }, status: "succeeded", source: "manual" })!;
    expect(e.summary).toBe("Nina Alvarez's payment of $350.00 was recorded, received outside the app.");
  });

  it("an offline reversal says why, and carries source and reason", () => {
    const returned = buildPaymentRefundedEntry({ ...base, payment, fullyRefunded: true, source: "manual", reason: "returned" })!;
    expect(returned.summary).toBe("Check 1042 from Nina Alvarez was returned: $350.00 reversed, the payment in full.");
    expect(returned.payload).toMatchObject({ source: "manual", reason: "returned", method: "check", received_on: "2026-12-02" });
    expect(returned.visibility).toBe("board");
    const error = buildPaymentRefundedEntry({ ...base, payment: { ...payment, amount: 50 }, fullyRefunded: false, source: "manual", reason: "entered_in_error" })!;
    expect(error.summary).toBe("Check 1042 from Nina Alvarez was entered in error: $50.00 reversed, part of the payment.");
    const refund = buildPaymentRefundedEntry({ ...base, payment: { ...payment, method: "cash", reference: null }, fullyRefunded: true, source: "manual", reason: "refund" })!;
    expect(refund.summary).toBe("$350.00 was refunded to Nina Alvarez outside the app — the payment in full.");
  });

  it("leaves a Stripe refund's sentence and payload as they were", () => {
    const e = buildPaymentRefundedEntry({ ...base, payment: { ...payment, method: "card", description: "November dues" }, fullyRefunded: false })!;
    expect(e.summary).toBe("$350.00 was refunded to Nina Alvarez (November dues) — part of the payment.");
    expect(e.payload).not.toHaveProperty("reason");
  });
});

describe("describePaidCharges (7.3 walk)", () => {
  it("names a plan payment's fund parts once, not twice", () => {
    expect(describePaidCharges(["Payment plan 1 of 6", "Payment plan 1 of 6"])).toBe("Payment plan 1 of 6");
  });
  it("keeps two different titles, a count past two, and null for credit", () => {
    expect(describePaidCharges(["March dues", "Roof assessment"])).toBe("March dues and Roof assessment");
    expect(describePaidCharges(["A", "A", "B"])).toBe("3 charges");
    expect(describePaidCharges([])).toBeNull();
  });
});
