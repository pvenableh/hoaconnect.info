import { describe, expect, it } from "vitest";
import { signState, STATE_TTL_MS, verifyState } from "#core/shared/quickbooks/state";

const key = Buffer.from("k".repeat(32));
const now = new Date("2026-12-05T12:00:00.000Z");
const p = { orgId: "org1", userId: "u1", nonce: "nonce-abc", exp: now.getTime() + STATE_TTL_MS };

describe("OAuth state", () => {
  it("round-trips with the matching cookie nonce", () => {
    expect(verifyState(signState(p, key), "nonce-abc", key, now)).toEqual({ orgId: "org1", userId: "u1" });
  });
  it("refuses a tampered payload or signature", () => {
    const s = signState(p, key);
    const [body, sig] = s.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ o: "org2", u: "u1", n: "nonce-abc", e: p.exp })).toString("base64url");
    expect(verifyState(`${forged}.${sig}`, "nonce-abc", key, now)).toBeNull();
    expect(verifyState(`${body}.${sig.slice(0, -2)}AA`, "nonce-abc", key, now)).toBeNull();
    expect(verifyState("garbage", "nonce-abc", key, now)).toBeNull();
    expect(verifyState("", "nonce-abc", key, now)).toBeNull();
  });
  it("refuses a different key", () => {
    expect(verifyState(signState(p, key), "nonce-abc", Buffer.from("z".repeat(32)), now)).toBeNull();
  });
  it("refuses once expired", () => {
    expect(verifyState(signState(p, key), "nonce-abc", key, new Date(p.exp - 1))).not.toBeNull();
    expect(verifyState(signState(p, key), "nonce-abc", key, new Date(p.exp))).toBeNull();
  });
  it("refuses a nonce mismatch or missing cookie", () => {
    const s = signState(p, key);
    expect(verifyState(s, "other", key, now)).toBeNull();
    expect(verifyState(s, null, key, now)).toBeNull();
    expect(verifyState(s, undefined, key, now)).toBeNull();
  });
  it("binds to the organization when one is expected", () => {
    const s = signState(p, key);
    expect(verifyState(s, "nonce-abc", key, now, "org1")).not.toBeNull();
    expect(verifyState(s, "nonce-abc", key, now, "org2")).toBeNull();
  });
});
