import { describe, expect, it } from "vitest";
import { CROCKFORD, formatPayCode, normalizePayCode, payCodeHash, payLinkCode } from "#core/shared/billing/pay-link-token";

const key = Buffer.alloc(32, 7);
const linkId = "3f2a9c1e-7b4d-4e8f-9a01-23456789abcd";

describe("pay link short code (D-102)", () => {
  it("is 10 Crockford symbols, derived from the link id", () => {
    const code = payLinkCode(linkId, key);
    expect(code).toHaveLength(10);
    for (const ch of code) expect(CROCKFORD).toContain(ch);
    expect(payLinkCode(linkId, key)).toBe(code);
    expect(payLinkCode(linkId.toUpperCase(), key)).toBe(code);
  });

  it("changes with the key and with the link", () => {
    const code = payLinkCode(linkId, key);
    expect(payLinkCode(linkId, Buffer.alloc(32, 8))).not.toBe(code);
    expect(payLinkCode("3f2a9c1e-7b4d-4e8f-9a01-23456789abce", key)).not.toBe(code);
  });

  it("spreads over the alphabet", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const id = `00000000-0000-4000-8000-${i.toString(16).padStart(12, "0")}`;
      for (const ch of payLinkCode(id, key)) seen.add(ch);
    }
    expect(seen.size).toBe(32);
  });

  it("prints as K7M2-QX9R-4T", () => {
    expect(formatPayCode("K7M2QX9R4T")).toBe("K7M2-QX9R-4T");
  });

  it("forgives what people type", () => {
    expect(normalizePayCode("k7m2-qx9r-4t")).toBe("K7M2QX9R4T");
    expect(normalizePayCode(" K7M2 QX9R 4T ")).toBe("K7M2QX9R4T");
    expect(normalizePayCode("ilo0-uuuu-11")).toBe("1100VVVV11");
    expect(normalizePayCode(formatPayCode(payLinkCode(linkId, key)))).toBe(payLinkCode(linkId, key));
  });

  it("refuses the wrong length or a symbol outside the alphabet", () => {
    expect(normalizePayCode("K7M2-QX9R-4")).toBeNull();
    expect(normalizePayCode("K7M2-QX9R-4TT")).toBeNull();
    expect(normalizePayCode("K7M2-QX9R-4!")).toBeNull();
    expect(normalizePayCode("")).toBeNull();
    expect(normalizePayCode(null)).toBeNull();
    expect(normalizePayCode("x".repeat(100))).toBeNull();
  });

  it("is stored only as a lookup hash that is not the code", () => {
    const code = payLinkCode(linkId, key);
    const h = payCodeHash(code, key);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(code.toLowerCase());
    expect(payCodeHash(code, Buffer.alloc(32, 8))).not.toBe(h);
  });
});
