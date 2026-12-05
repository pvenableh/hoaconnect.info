import { describe, expect, it } from "vitest";
import { authorizeUrl, needsRefresh, refreshExpired, rotate, tokensFrom } from "#core/shared/quickbooks/oauth";

const now = new Date("2026-12-05T12:00:00.000Z");
const resp = { access_token: "a1", refresh_token: "r1", expires_in: 3600, x_refresh_token_expires_in: 8_640_000 };

describe("authorizeUrl", () => {
  it("carries client, scope, redirect, code flow and state", () => {
    const u = new URL(authorizeUrl({ clientId: "cid", redirectUri: "https://x.test/api/quickbooks/callback", state: "s.t", env: "sandbox" }));
    expect(u.origin + u.pathname).toBe("https://appcenter.intuit.com/connect/oauth2");
    expect(u.searchParams.get("client_id")).toBe("cid");
    expect(u.searchParams.get("scope")).toBe("com.intuit.quickbooks.accounting");
    expect(u.searchParams.get("redirect_uri")).toBe("https://x.test/api/quickbooks/callback");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("state")).toBe("s.t");
  });
});

describe("tokensFrom and expiry maths", () => {
  it("access ends in 60 minutes, refresh in 100 days", () => {
    const t = tokensFrom(resp, now, "123");
    expect(t.accessExpiresAt).toBe("2026-12-05T13:00:00.000Z");
    expect(t.refreshExpiresAt).toBe("2027-03-15T12:00:00.000Z");
    expect(t.realmId).toBe("123");
  });
  it("refuses a response without tokens", () => {
    expect(() => tokensFrom({ refresh_token: "r" }, now)).toThrow();
    expect(() => tokensFrom({ access_token: "a" }, now)).toThrow();
  });
  it("needsRefresh uses a five minute skew", () => {
    const t = tokensFrom(resp, now, "1");
    expect(needsRefresh(t, new Date(now.getTime() + 54 * 60_000))).toBe(false);
    expect(needsRefresh(t, new Date(now.getTime() + 55 * 60_000))).toBe(true);
    expect(needsRefresh(t, new Date(now.getTime() + 61 * 60_000))).toBe(true);
    expect(needsRefresh(t, new Date(now.getTime() + 59 * 60_000), 0)).toBe(false);
  });
  it("refreshExpired after 100 days", () => {
    const t = tokensFrom(resp, now, "1");
    expect(refreshExpired(t, new Date(now.getTime() + 99 * 86_400_000))).toBe(false);
    expect(refreshExpired(t, new Date(now.getTime() + 101 * 86_400_000))).toBe(true);
  });
});

describe("rotate", () => {
  const prev = tokensFrom(resp, now, "123");
  const later = new Date(now.getTime() + 3_500_000);
  it("always replaces the refresh token, keeps the realm, moves both expiries", () => {
    const next = rotate(prev, { access_token: "a2", refresh_token: "r2", expires_in: 3600, x_refresh_token_expires_in: 8_640_000 }, later);
    expect(next.refreshToken).toBe("r2");
    expect(next.accessToken).toBe("a2");
    expect(next.realmId).toBe("123");
    expect(next.accessExpiresAt).toBe("2026-12-05T13:58:20.000Z");
  });
  it("replaces even when Intuit hands back the same value", () => {
    expect(rotate(prev, { access_token: "a2", refresh_token: "r1" }, later).refreshToken).toBe("r1");
  });
  it("throws when the new refresh token is missing", () => {
    expect(() => rotate(prev, { access_token: "a2", expires_in: 3600 }, later)).toThrow();
  });
});
