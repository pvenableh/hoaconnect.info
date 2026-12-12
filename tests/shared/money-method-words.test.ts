// methodWords (spec-payments-owner §5.3): the receipt's and My account's
// "Visa ••4242", from the saved method or, for one not saved, the brand the
// webhook kept on the payment (2.6).
import { describe, it, expect } from "vitest";
import { methodWords } from "#core/shared/money/my-account";

const card = { id: "t", stripe_payment_method: "card", stripe_payment_method_id: "pm_1", last4: "4242" };

describe("methodWords", () => {
  it("names a saved card by its brand", () => {
    expect(methodWords(card, () => "visa")).toBe("Visa ••4242");
  });
  it("a card that was not saved takes the brand kept on the payment", () => {
    expect(methodWords({ ...card, metadata: { method_brand: "mastercard" } }, () => null)).toBe("Mastercard ••4242");
  });
  it("a bank not saved takes its bank name", () => {
    expect(methodWords({ ...card, stripe_payment_method: "us_bank_account", last4: "6789", metadata: { method_brand: "STRIPE TEST BANK" } }, () => null)).toBe("STRIPE TEST BANK ••6789");
  });
  it("with neither, it says what it knows", () => {
    expect(methodWords(card, () => null)).toBe("Card ••4242");
  });
  it("an offline payment names its method and reference", () => {
    expect(methodWords({ id: "t", method: "check", reference: "1042" }, () => null)).toBe("Check 1042");
  });
});
