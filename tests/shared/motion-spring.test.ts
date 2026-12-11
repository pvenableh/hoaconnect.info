import { describe, it, expect } from "vitest";
import { spring, springEase, springLinear, SPRING } from "#core/shared/motion/spring";

/** Largest progress value over the settle window. */
function peak(opts: Parameters<typeof spring>[0]): number {
  const s = spring(opts);
  let max = 0;
  for (let t = 0; t <= s.duration; t += 0.002) max = Math.max(max, s.at(t));
  return max;
}

describe("spring", () => {
  it("starts at 0 and settles at 1 in finite time", () => {
    for (const opts of [SPRING.snappy, SPRING.smooth, SPRING.lift, { response: 0.4, damping: 1.6 }]) {
      const s = spring(opts);
      expect(s.at(0)).toBe(0);
      expect(Number.isFinite(s.duration)).toBe(true);
      expect(s.duration).toBeGreaterThan(0);
      expect(s.duration).toBeLessThan(5);
      expect(Math.abs(1 - s.at(s.duration))).toBeLessThan(0.001);
      expect(Math.abs(1 - s.at(s.duration * 1.5))).toBeLessThan(0.001);
    }
  });
  it("takes longer to settle with a slower response", () => {
    expect(spring({ response: 0.8, damping: 0.86 }).duration).toBeGreaterThan(spring({ response: 0.35, damping: 0.86 }).duration);
    expect(spring({ response: 0.8, damping: 1 }).duration).toBeGreaterThan(spring({ response: 0.4, damping: 1 }).duration);
  });
  it("never overshoots when critically damped (or overdamped)", () => {
    expect(peak(SPRING.smooth)).toBeLessThanOrEqual(1);
    expect(peak({ response: 0.4, damping: 1.5 })).toBeLessThanOrEqual(1);
  });
  it("overshoots when underdamped, bounded, and more with less damping", () => {
    const lift = peak(SPRING.lift);
    const snappy = peak(SPRING.snappy);
    const loose = peak({ response: 0.3, damping: 0.4 });
    expect(snappy).toBeGreaterThan(1);
    expect(lift).toBeGreaterThan(snappy);
    expect(loose).toBeGreaterThan(lift);
    // Peak overshoot of a damped oscillator is exp(-pi * zeta / sqrt(1 - zeta^2)).
    expect(lift - 1).toBeCloseTo(Math.exp((-Math.PI * 0.7) / Math.sqrt(1 - 0.49)), 2);
    expect(loose).toBeLessThan(1.5);
  });
  it("seeds the early curve with the release velocity", () => {
    const still = spring(SPRING.snappy);
    const thrown = spring({ ...SPRING.snappy, velocity: 8 });
    expect(thrown.at(0.02)).toBeGreaterThan(still.at(0.02));
    // Initial slope ≈ the seeded velocity.
    expect(thrown.at(0.001) / 0.001).toBeCloseTo(8, 0);
  });
});

describe("springEase", () => {
  it("is exactly 0 and 1 at the ends", () => {
    for (const opts of Object.values(SPRING)) {
      const ease = springEase(opts);
      expect(ease(0)).toBe(0);
      expect(ease(1)).toBe(1);
      expect(ease(0.5)).toBeGreaterThan(0.5);
    }
  });
});

describe("springLinear", () => {
  it("is a well-formed linear() string from 0 to exactly 1", () => {
    for (const opts of Object.values(SPRING)) {
      const { easing, duration } = springLinear(opts);
      expect(easing).toMatch(/^linear\((-?\d+(\.\d+)?, )+1\)$/);
      expect(easing.startsWith("linear(0,")).toBe(true);
      expect(easing.split(", ")).toHaveLength(61);
      expect(Number.isInteger(duration)).toBe(true);
      expect(duration).toBeGreaterThan(100);
      for (const v of easing.slice(7, -1).split(", ")) expect(v.replace(/^-?\d+\.?/, "").length).toBeLessThanOrEqual(4);
    }
  });
  it("honours the sample count", () => {
    expect(springLinear(SPRING.smooth, 10).easing.split(", ")).toHaveLength(11);
  });
});

describe("SPRING presets", () => {
  it("are the plan's three", () => {
    expect(SPRING.snappy).toEqual({ response: 0.35, damping: 0.86 });
    expect(SPRING.smooth).toEqual({ response: 0.5, damping: 1 });
    expect(SPRING.lift).toEqual({ response: 0.3, damping: 0.7 });
  });
});
