/**
 * The low-end fallback heuristic (plan-home-hybrid (b)): `html.lite` turns the
 * blur off and the page recede and tile jiggle with it, so it must only catch
 * devices that report being small — never a browser that reports nothing.
 */
import { describe, it, expect } from "vitest";
import { isLiteDevice } from "#core/shared/motion/lite";

describe("isLiteDevice", () => {
  it("is lite at 2 GB of memory or less", () => {
    expect(isLiteDevice({ deviceMemory: 2 })).toBe(true);
    expect(isLiteDevice({ deviceMemory: 1, hardwareConcurrency: 8 })).toBe(true);
    expect(isLiteDevice({ deviceMemory: 0.5 })).toBe(true);
  });

  it("is lite at 4 cores or fewer", () => {
    expect(isLiteDevice({ hardwareConcurrency: 4 })).toBe(true);
    expect(isLiteDevice({ deviceMemory: 8, hardwareConcurrency: 2 })).toBe(true);
  });

  it("is not lite on a capable device", () => {
    expect(isLiteDevice({ deviceMemory: 4, hardwareConcurrency: 8 })).toBe(false);
    expect(isLiteDevice({ deviceMemory: 8 })).toBe(false);
    expect(isLiteDevice({ hardwareConcurrency: 6 })).toBe(false);
  });

  it("an unreported value never counts (Safari reports neither)", () => {
    expect(isLiteDevice({})).toBe(false);
    expect(isLiteDevice({ deviceMemory: undefined, hardwareConcurrency: undefined })).toBe(false);
    expect(isLiteDevice({ deviceMemory: 0, hardwareConcurrency: 0 })).toBe(false);
    expect(isLiteDevice({ deviceMemory: Number.NaN })).toBe(false);
  });
});
