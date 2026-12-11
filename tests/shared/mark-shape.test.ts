import { describe, it, expect } from "vitest";
import { iconHint, isSquareMark } from "#core/shared/branding/mark-shape";

const wide = { width: 2509, height: 1054 };
const square = { width: 1024, height: 1024 };

describe("isSquareMark", () => {
  it("allows a few pixels off square, not more", () => {
    expect(isSquareMark(square)).toBe(true);
    expect(isSquareMark({ width: 512, height: 500 })).toBe(true);
    expect(isSquareMark({ width: 512, height: 400 })).toBe(false);
    expect(isSquareMark({ width: 400, height: 512 })).toBe(false);
  });
});

describe("iconHint", () => {
  it("says when the icon isn't square", () => {
    expect(iconHint({ hasLogo: true, hasIcon: true, logo: wide, icon: wide })).toContain("2509 × 1054px");
  });
  it("asks for an icon when only a logo that isn't square is set", () => {
    expect(iconHint({ hasLogo: true, hasIcon: false, logo: wide })).toContain("Add a square icon");
  });
  it("is quiet when the marks fit, or nothing is set", () => {
    expect(iconHint({ hasLogo: true, hasIcon: true, logo: wide, icon: square })).toBeNull();
    expect(iconHint({ hasLogo: true, hasIcon: false, logo: square })).toBeNull();
    expect(iconHint({ hasLogo: false, hasIcon: false })).toBeNull();
  });
  it("is quiet until a size is known", () => {
    expect(iconHint({ hasLogo: true, hasIcon: true, icon: null })).toBeNull();
    expect(iconHint({ hasLogo: true, hasIcon: false, logo: { width: 0, height: 0 } })).toBeNull();
  });
});
