import { describe, expect, it } from "vitest";
import { isQuietNow, localMinutes, parseClock } from "#core/shared/phone/hours";

const NY = "America/New_York";
const q = (start: string | null, end: string | null, enabled = true) => ({ enabled, start, end });
// 2026-06-15 is EDT (UTC-4): 18:00Z is 14:00 local.
const at = (iso: string) => new Date(iso);

describe("isQuietNow", () => {
  it("daytime window: inside, outside, start inclusive, end exclusive", () => {
    const w = q("09:00", "17:00");
    expect(isQuietNow(w, at("2026-06-15T18:00:00Z"), NY)).toBe(true); // 14:00
    expect(isQuietNow(w, at("2026-06-15T22:00:00Z"), NY)).toBe(false); // 18:00
    expect(isQuietNow(w, at("2026-06-15T13:00:00Z"), NY)).toBe(true); // 09:00 exactly
    expect(isQuietNow(w, at("2026-06-15T12:59:00Z"), NY)).toBe(false); // 08:59
    expect(isQuietNow(w, at("2026-06-15T20:59:00Z"), NY)).toBe(true); // 16:59
    expect(isQuietNow(w, at("2026-06-15T21:00:00Z"), NY)).toBe(false); // 17:00 exactly
  });
  it("runs past midnight", () => {
    const w = q("21:00", "07:00");
    expect(isQuietNow(w, at("2026-06-16T01:00:00Z"), NY)).toBe(true); // 21:00 Mon
    expect(isQuietNow(w, at("2026-06-16T05:00:00Z"), NY)).toBe(true); // 01:00 Tue
    expect(isQuietNow(w, at("2026-06-16T10:59:00Z"), NY)).toBe(true); // 06:59
    expect(isQuietNow(w, at("2026-06-16T11:00:00Z"), NY)).toBe(false); // 07:00
    expect(isQuietNow(w, at("2026-06-15T20:59:00Z"), NY)).toBe(false); // 16:59
    expect(isQuietNow(w, at("2026-06-16T00:59:00Z"), NY)).toBe(false); // 20:59
  });
  it("uses the community's clock, so a spring-forward day keeps wall time", () => {
    // 2026-03-08: clocks jump 02:00 -> 03:00 in New York.
    const w = q("02:30", "05:00");
    expect(localMinutes(NY, at("2026-03-08T06:59:00Z"))).toBe(1 * 60 + 59); // 01:59 EST
    expect(localMinutes(NY, at("2026-03-08T07:00:00Z"))).toBe(3 * 60); // 03:00 EDT
    expect(isQuietNow(w, at("2026-03-08T07:00:00Z"), NY)).toBe(true);
    expect(isQuietNow(w, at("2026-03-08T06:59:00Z"), NY)).toBe(false);
    expect(isQuietNow(w, at("2026-03-08T09:00:00Z"), NY)).toBe(false); // 05:00 EDT
  });
  it("uses the fall-back day: 01:30 happens twice and is quiet both times", () => {
    const w = q("01:00", "02:00");
    expect(isQuietNow(w, at("2026-11-01T05:30:00Z"), NY)).toBe(true); // 01:30 EDT
    expect(isQuietNow(w, at("2026-11-01T06:30:00Z"), NY)).toBe(true); // 01:30 EST
    expect(isQuietNow(w, at("2026-11-01T07:00:00Z"), NY)).toBe(false); // 02:00 EST
  });
  it("another zone", () => {
    expect(isQuietNow(q("09:00", "17:00"), at("2026-06-15T15:00:00Z"), NY)).toBe(true); // 11:00
    expect(isQuietNow(q("09:00", "17:00"), at("2026-06-15T15:00:00Z"), "America/Los_Angeles")).toBe(false); // 08:00
  });
  it("start equal to end, off, unset or malformed is never quiet", () => {
    const now = at("2026-06-15T18:00:00Z");
    expect(isQuietNow(q("09:00", "09:00"), now, NY)).toBe(false);
    expect(isQuietNow(q("00:00", "00:00"), now, NY)).toBe(false);
    expect(isQuietNow(q("00:00", "23:59", false), now, NY)).toBe(false);
    expect(isQuietNow(q(null, "17:00"), now, NY)).toBe(false);
    expect(isQuietNow(q("9am", "17:00"), now, NY)).toBe(false);
    expect(isQuietNow(null, now, NY)).toBe(false);
  });
  it("falls back to the default zone for a bad one", () => {
    expect(isQuietNow(q("09:00", "17:00"), at("2026-06-15T18:00:00Z"), "Not/AZone")).toBe(true);
  });
});

describe("parseClock", () => {
  it("reads HH:mm only", () => {
    expect(parseClock("07:05")).toBe(425);
    expect(parseClock("24:00")).toBeNull();
    expect(parseClock("7:05")).toBeNull();
    expect(parseClock(null)).toBeNull();
  });
});
