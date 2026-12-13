import { describe, expect, it } from "vitest";
import {
  PAY_LINK_TTL_S,
  PAY_TOKEN_LENGTH,
  RESEND_HANDLE_VERSION,
  payLinkExpiry,
  payLinkKeys,
  signPayToken,
  verifyPayToken,
} from "#core/shared/billing/pay-link-token";

const key = Buffer.alloc(32, 7);
const other = Buffer.alloc(32, 9);
const linkId = "3f2a9c1e-7b4d-4e8f-9a01-23456789abcd";
const now = new Date("2026-12-13T12:00:00.000Z");
const exp = payLinkExpiry(now);
const token = signPayToken({ linkId, exp }, key);

/** Flip one bit of byte `i` and re-encode. */
function flip(t: string, i: number): string {
  const b = Buffer.from(t, "base64url");
  b[i] = b[i]! ^ 0x01;
  return b.toString("base64url");
}

describe("pay link token (D-100)", () => {
  it("is 50 characters of base64url and round-trips", () => {
    expect(token).toHaveLength(PAY_TOKEN_LENGTH);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(verifyPayToken(token, [key], now)).toEqual({ linkId, exp });
  });

  it("expires 60 days after minting", () => {
    expect(exp - Math.floor(now.getTime() / 1000)).toBe(PAY_LINK_TTL_S);
    expect(PAY_LINK_TTL_S).toBe(60 * 86_400);
  });

  it("refuses a flipped bit in every byte range", () => {
    // Byte 0 is the version: a flip is malformed. Every other byte is under the MAC.
    expect(verifyPayToken(flip(token, 0), [key], now)).toEqual({ error: "malformed" });
    for (const i of [1, 8, 16, 17, 20, 21, 30, 36]) {
      expect(verifyPayToken(flip(token, i), [key], now), `byte ${i}`).toEqual({ error: "bad_signature" });
    }
  });

  it("refuses truncated, extended and non-canonical tokens", () => {
    expect(verifyPayToken(token.slice(0, -1), [key], now)).toEqual({ error: "malformed" });
    expect(verifyPayToken(`${token}A`, [key], now)).toEqual({ error: "malformed" });
    expect(verifyPayToken(`${token}AAAA`, [key], now)).toEqual({ error: "malformed" });
    expect(verifyPayToken("", [key], now)).toEqual({ error: "malformed" });
    expect(verifyPayToken(null, [key], now)).toEqual({ error: "malformed" });
    expect(verifyPayToken(token.replace(/.$/, "+"), [key], now)).toEqual({ error: "malformed" });
    // The last symbol carries 4 slack bits: another spelling of the same bytes is refused.
    const last = token.at(-1)!;
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const sibling = alphabet[alphabet.indexOf(last) ^ 1]!;
    expect(verifyPayToken(token.slice(0, -1) + sibling, [key], now)).not.toEqual({ linkId, exp });
  });

  it("refuses the wrong key, and no key at all", () => {
    expect(verifyPayToken(token, [other], now)).toEqual({ error: "bad_signature" });
    expect(verifyPayToken(token, [], now)).toEqual({ error: "malformed" });
  });

  it("accepts the previous key during a rotation", () => {
    const old = signPayToken({ linkId, exp }, other);
    expect(verifyPayToken(old, [key, other], now)).toEqual({ linkId, exp });
    expect(verifyPayToken(old, [key], now)).toEqual({ error: "bad_signature" });
  });

  it("refuses a resend handle where a pay token is expected, and the reverse", () => {
    const handle = signPayToken({ linkId, exp }, key, RESEND_HANDLE_VERSION);
    expect(verifyPayToken(handle, [key], now)).toEqual({ error: "malformed" });
    expect(verifyPayToken(token, [key], now, RESEND_HANDLE_VERSION)).toEqual({ error: "malformed" });
    expect(verifyPayToken(handle, [key], now, RESEND_HANDLE_VERSION)).toEqual({ linkId, exp });
  });

  it("is expired at its expiry second, and names its link for the resend", () => {
    expect(verifyPayToken(token, [key], new Date(exp * 1000 - 1000))).toEqual({ linkId, exp });
    expect(verifyPayToken(token, [key], new Date(exp * 1000))).toEqual({ error: "expired", linkId });
  });

  it("checks the signature before the expiry: a forged expired token is bad_signature", () => {
    const forged = signPayToken({ linkId, exp: 10 }, other);
    expect(verifyPayToken(forged, [key], now)).toEqual({ error: "bad_signature" });
  });

  it("refuses to sign a link id that is not a UUID", () => {
    expect(() => signPayToken({ linkId: "nope", exp }, key)).toThrow();
  });
});

describe("payLinkKeys (fail closed)", () => {
  const b64 = (n: number) => Buffer.alloc(n, 1).toString("base64");
  it("is empty when unset or shorter than 32 bytes", () => {
    expect(payLinkKeys(undefined)).toEqual([]);
    expect(payLinkKeys("")).toEqual([]);
    expect(payLinkKeys(b64(31))).toEqual([]);
  });
  it("is current then previous", () => {
    const keys = payLinkKeys(b64(32), Buffer.alloc(40, 2).toString("base64"));
    expect(keys).toHaveLength(2);
    expect(keys[0]!.length).toBe(32);
    expect(keys[1]!.length).toBe(40);
  });
  it("drops a short previous key but keeps the current", () => {
    expect(payLinkKeys(b64(32), b64(8))).toHaveLength(1);
  });
});
