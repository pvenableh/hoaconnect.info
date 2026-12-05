import { describe, expect, it } from "vitest";
import { createRealmLimiter, retryAfterMs } from "#core/shared/quickbooks/rate-limit";

describe("realm limiter", () => {
  it("allows 10 in a second, then says how long to wait", () => {
    let t = 1_000_000;
    const l = createRealmLimiter(undefined, () => t);
    for (let i = 0; i < 10; i++) expect(l.take()).toEqual({ ok: true });
    t += 300;
    expect(l.take()).toEqual({ ok: false, waitMs: 700 });
    t += 700;
    expect(l.take()).toEqual({ ok: true });
  });
  it("allows 500 in a minute, then waits for the oldest to age out", () => {
    let t = 0;
    const l = createRealmLimiter(undefined, () => t);
    for (let i = 0; i < 500; i++) {
      t = Math.floor(i / 10) * 1100; // 10 per burst, a burst every 1.1 s: 55 s in all
      expect(l.take()).toEqual({ ok: true });
    }
    t = 55_000;
    expect(l.take()).toEqual({ ok: false, waitMs: 5_000 });
    t = 60_000;
    expect(l.take()).toEqual({ ok: true });
  });
  it("a refused take does not use a slot", () => {
    let t = 0;
    const l = createRealmLimiter({ perMinute: 500, perSecond: 2 }, () => t);
    l.take();
    l.take();
    expect(l.take().ok).toBe(false);
    expect(l.take().ok).toBe(false);
    t = 1000;
    expect(l.take().ok).toBe(true);
    expect(l.take().ok).toBe(true);
    expect(l.take().ok).toBe(false);
  });
});

describe("retryAfterMs", () => {
  it("429 is 60 s by default", () => {
    expect(retryAfterMs(429, {})).toBe(60_000);
    expect(retryAfterMs(429)).toBe(60_000);
  });
  it("429 honours a Retry-After header, plain or Headers", () => {
    expect(retryAfterMs(429, { "Retry-After": "12" })).toBe(12_000);
    expect(retryAfterMs(429, new Headers({ "retry-after": "5" }))).toBe(5_000);
    expect(retryAfterMs(429, { "retry-after": "soon" })).toBe(60_000);
  });
  it("other statuses are not throttles", () => {
    expect(retryAfterMs(200, {})).toBeNull();
    expect(retryAfterMs(500, { "retry-after": "5" })).toBeNull();
  });
});
