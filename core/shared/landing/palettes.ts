/**
 * The public site's accent palettes (docs/spec-public-site.md, "Palettes";
 * the study: https://claude.ai/artifact/2u11t3YJSANSeKEmvex2ZN).
 *
 * An admin picks a swatch, never a colour. Each palette is one hue with a
 * light-page and a dark-page value. Both pass 4.5:1 as words on every look's
 * page, tinted band and cards, so the accent can carry numbers, labels, rules
 * and link underlines. Buttons are set in ink, except in the two heritage
 * palettes, which keep their reference sites' filled buttons with dark ink:
 *
 *   cyan  1033lenox.com's blue, unchanged (#00bfff / #35cdff). 1033 Lenox
 *         wears it so its site keeps matching the reference.
 *   gold  the reference gold (#c9a96e) with warm greys, as before.
 *
 * "default" is the look's own palette: Harbour for Classic, Graphite for
 * Modern, Brass for Luxury. It is resolved here, so a stored "default" follows
 * the look when the look changes.
 *
 * The values live in landing.css (`html.landing-palette-<id>`); the hex here
 * is what the builder draws as the swatch and what the app's community colour
 * starts from when the community has not set one (decided 2026-12-18: the two
 * stay separate settings but start the same).
 *
 * Pure: no Vue, no Directus.
 */

export const LANDING_PALETTE_IDS = ["default", "harbour", "ink", "brass", "sage", "bordeaux", "clay", "graphite", "cyan", "gold"] as const;
export type LandingPalette = (typeof LANDING_PALETTE_IDS)[number];
export type LandingSwatchId = Exclude<LandingPalette, "default">;
export type LandingLook = "classic" | "modern" | "luxury";

export interface LandingSwatch {
  id: LandingSwatchId;
  label: string;
  /** A few plain words for the builder. */
  hint: string;
  /** The accent on a light page and on a dark page. */
  light: string;
  dark: string;
  /** Keeps its reference site's filled buttons instead of ink ones. */
  heritage?: boolean;
}

export const LANDING_SWATCHES: readonly LandingSwatch[] = [
  { id: "harbour", label: "Harbour", hint: "Deep harbour teal", light: "#1e5468", dark: "#8dbfce" },
  { id: "ink", label: "Ink blue", hint: "Navy of a fountain pen", light: "#2b4163", dark: "#a9bbd6" },
  { id: "brass", label: "Brass", hint: "Aged brass", light: "#7f6136", dark: "#cdae7a" },
  { id: "sage", label: "Sage", hint: "Garden green, gone grey", light: "#4d5f45", dark: "#a9ba9c" },
  { id: "bordeaux", label: "Bordeaux", hint: "Wine red, for brick buildings", light: "#74303a", dark: "#d69ca2" },
  { id: "clay", label: "Clay", hint: "Terracotta, warm and dry", light: "#93472f", dark: "#dfa286" },
  { id: "graphite", label: "Graphite", hint: "No colour at all: black and white", light: "#2e2e2e", dark: "#dad6ce" },
  { id: "cyan", label: "Cyan", hint: "Bright blue, with blue buttons", light: "#00bfff", dark: "#35cdff", heritage: true },
  { id: "gold", label: "Warm gold", hint: "Gold with warm greys, gold buttons", light: "#c9a96e", dark: "#d4ba8a", heritage: true },
];

/** Each look's own palette: what "default" means. */
export const LOOK_DEFAULT_PALETTE: Readonly<Record<LandingLook, LandingSwatchId>> = {
  classic: "harbour",
  modern: "graphite",
  luxury: "brass",
};

export const isLandingPalette = (v: unknown): v is LandingPalette =>
  typeof v === "string" && (LANDING_PALETTE_IDS as readonly string[]).includes(v);

const lookOf = (style: unknown): LandingLook => (style === "modern" || style === "luxury" ? style : "classic");

/** The swatch a site wears: its own choice, else its look's. */
export function resolveLandingPalette(style: unknown, palette: unknown): LandingSwatchId {
  return isLandingPalette(palette) && palette !== "default" ? palette : LOOK_DEFAULT_PALETTE[lookOf(style)];
}

/** The `html` class that wears it. */
export function landingPaletteClass(style: unknown, palette: unknown): string {
  return `landing-palette-${resolveLandingPalette(style, palette)}`;
}

export function landingSwatch(id: LandingSwatchId): LandingSwatch {
  return LANDING_SWATCHES.find((s) => s.id === id) ?? LANDING_SWATCHES[0]!;
}

/** Every palette class, so a surface can take all of them off. */
export const LANDING_PALETTE_CLASSES: readonly string[] = LANDING_SWATCHES.map((s) => `landing-palette-${s.id}`);

/**
 * The community's site colour as one hex (the light-page value), from its
 * settings. The app's community colour starts here when the community has not
 * picked one of its own.
 */
export function communitySiteColor(settings: { theme?: unknown; landing?: { palette?: unknown } | null } | null | undefined): string {
  return landingSwatch(resolveLandingPalette(settings?.theme, settings?.landing?.palette)).light;
}
