import { describe, expect, it } from "vitest";
import { BLOCKED_AREA_CODES, callerIdFrom, formatPhone, isDialableNumber, toE164 } from "#core/shared/phone/numbers";

describe("toE164", () => {
  it("reads ten, eleven and formatted digits", () => {
    expect(toE164("5551234567")).toBe("+15551234567");
    expect(toE164("15551234567")).toBe("+15551234567");
    expect(toE164("(555) 123-4567")).toBe("+15551234567");
    expect(toE164("1-555-123-4567")).toBe("+15551234567");
    expect(toE164("+1 (555) 123-4567")).toBe("+15551234567");
  });
  it("refuses everything else", () => {
    expect(toE164("555123456")).toBeNull();
    expect(toE164("25551234567")).toBeNull();
    expect(toE164("+442071838750")).toBeNull();
    expect(toE164("")).toBeNull();
    expect(toE164(null)).toBeNull();
  });
});

describe("isDialableNumber", () => {
  it("needs a real area code and exchange", () => {
    expect(isDialableNumber("+12125550142")).toBe(true);
    expect(isDialableNumber("+11255550142")).toBe(false);
    expect(isDialableNumber("+12121550142")).toBe(false);
    expect(isDialableNumber("+442071838750")).toBe(false);
    expect(isDialableNumber(null)).toBe(false);
  });
  it("refuses each area code that bills as international or premium", () => {
    expect(BLOCKED_AREA_CODES.size).toBe(37);
    for (const code of BLOCKED_AREA_CODES) expect(isDialableNumber(`+1${code}5550142`), code).toBe(false);
  });
  it("refuses the premium 976 exchange in any area code", () => {
    expect(isDialableNumber("+12129760142")).toBe(false);
    expect(isDialableNumber("+12129750142")).toBe(true);
  });
  it("a hidden caller's placeholder is no number", () => {
    for (const from of ["+266696687", "+7378742833", "+86282452253"]) {
      expect(callerIdFrom(from), from).toBeNull();
      expect(formatPhone(from), from).toBe("Unknown caller");
    }
  });
  it("allows 787, 939 and 340", () => {
    for (const code of ["787", "939", "340"]) expect(isDialableNumber(`+1${code}5550142`), code).toBe(true);
  });
});

describe("formatPhone", () => {
  it("formats +1 numbers", () => {
    expect(formatPhone("+15551230142")).toBe("(555) 123-0142");
  });
  it("leaves other valid numbers as they are", () => {
    expect(formatPhone("+442071838750")).toBe("+442071838750");
  });
  it("says Unknown caller when it does not match", () => {
    for (const v of [null, undefined, "", "anonymous", "+0123", "5551230142", "+1555"]) expect(formatPhone(v)).toBe("Unknown caller");
  });
});

describe("callerIdFrom", () => {
  it("keeps a valid number and drops a hidden one", () => {
    expect(callerIdFrom("+15551230142")).toBe("+15551230142");
    expect(callerIdFrom("anonymous")).toBeNull();
    expect(callerIdFrom("")).toBeNull();
  });
});
