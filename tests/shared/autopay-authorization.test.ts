/** The words an owner agrees to (docs/spec-payments-owner.md §4.6, §4.8). */
import { describe, it, expect } from "vitest";
import { AUTHORIZATION_TEXT_VERSION, authorizationMethodLabel, autopayAuthorizationText } from "#core/shared/billing/autopay-authorization";

const base = { orgName: "Oak Court", scope: "dues" as const, methodLabel: "Chase bank account ending 6789" };

describe("autopayAuthorizationText", () => {
  it("says the ceiling is for a calendar month, not one charge", () => {
    const text = autopayAuthorizationText({ ...base, ceiling: 1500 });
    expect(text).toContain("If autopay in a calendar month would be more than $1,500.00, Oak Court will not charge it and will tell me.");
    expect(text).not.toContain("If a charge would be");
  });
  it("says nothing about a ceiling when there is none", () => {
    expect(autopayAuthorizationText(base)).not.toContain("calendar month");
  });
  it("covers interest on dues, so it stays true when a community charges it", () => {
    expect(autopayAuthorizationText(base)).toContain("my monthly dues, with any late fees and interest on them,");
  });
  it("is version 2", () => expect(AUTHORIZATION_TEXT_VERSION).toBe("2"));
});

describe("authorizationMethodLabel", () => {
  it("names a card and a bank", () => {
    expect(authorizationMethodLabel({ type: "card", brand: "visa", last4: "4242" })).toBe("Visa card ending 4242");
    expect(authorizationMethodLabel({ type: "us_bank_account", brand: "Chase", last4: "6789" })).toBe("Chase bank account ending 6789");
    expect(authorizationMethodLabel({ type: "us_bank_account", brand: "STRIPE TEST BANK", last4: "6789" })).toBe("STRIPE TEST BANK account ending 6789");
  });
});
