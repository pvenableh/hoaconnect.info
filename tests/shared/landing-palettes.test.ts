import { describe, expect, it } from "vitest";
import {
  LANDING_PALETTE_CLASSES,
  LANDING_SWATCHES,
  LOOK_DEFAULT_PALETTE,
  communitySiteColor,
  landingPaletteClass,
  resolveLandingPalette,
} from "../../core/shared/landing/palettes";
import { readFileSync } from "node:fs";

const css = readFileSync("core/app/assets/css/landing.css", "utf8");

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

describe("landing palettes", () => {
  it("each look wears its own palette when none is chosen", () => {
    expect(LOOK_DEFAULT_PALETTE).toEqual({ classic: "harbour", modern: "graphite", luxury: "brass" });
    expect(resolveLandingPalette("classic", "default")).toBe("harbour");
    expect(resolveLandingPalette("modern", undefined)).toBe("graphite");
    expect(resolveLandingPalette("luxury", "nonsense")).toBe("brass");
    expect(resolveLandingPalette(undefined, undefined)).toBe("harbour");
  });

  it("a chosen palette wins over the look's", () => {
    expect(resolveLandingPalette("modern", "bordeaux")).toBe("bordeaux");
    expect(landingPaletteClass("luxury", "gold")).toBe("landing-palette-gold");
  });

  it("every swatch has its css, light and dark", () => {
    for (const cls of LANDING_PALETTE_CLASSES) {
      if (cls === "landing-palette-gold") continue; // gold's ramp is its own block
      expect(css).toContain(`html.${cls}:is(.theme-classic-light, .theme-modern-light, .theme-luxury-light)`);
      expect(css).toContain(`html.${cls}:is(.theme-classic-dark, .theme-modern-dark, .theme-luxury-dark)`);
    }
  });

  it("the quiet palettes read as words on every look's page", () => {
    const lightGrounds = ["#ffffff", "#fdfcfa", "#f7f5f0"];
    const darkGrounds = ["#121417", "#1c1915", "#2a2620"];
    for (const sw of LANDING_SWATCHES.filter((s) => !s.heritage)) {
      for (const g of lightGrounds) expect(contrast(sw.light, g), `${sw.id} on ${g}`).toBeGreaterThanOrEqual(4.5);
      for (const g of darkGrounds) expect(contrast(sw.dark, g), `${sw.id} on ${g}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("the app's community colour starts on the site's swatch", () => {
    expect(communitySiteColor({ theme: "luxury" })).toBe("#7f6136");
    expect(communitySiteColor({ theme: "classic", landing: { palette: "cyan" } })).toBe("#00bfff");
    expect(communitySiteColor(null)).toBe("#1e5468");
  });
});
