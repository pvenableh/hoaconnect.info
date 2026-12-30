/**
 * Image URLs for Directus assets: always a named preset (`?key=<preset>`).
 *
 * Every size, crop, format and quality the app shows an image at is one of the
 * storage asset presets defined on the Directus instance
 * (docs/plan-directus-image-presets.md). Directus stores one copy of an image
 * per size it is asked for, so a fixed list bounds that, and lets Directus
 * refuse any other size. `pnpm audit:asset-sizes` fails on a custom size
 * (`?width=`, `&format=`…) anywhere but here.
 *
 * Adding a preset: add it on Directus first (Settings → Files & Storage →
 * Storage Asset Presets), then here. A `?key=` Directus doesn't define answers
 * HTTP 400 (a broken image).
 */
export const ASSET_PRESETS = [
  /** Square, cover, WebP: avatars and small thumbnails, sharp up to 48 px on screen. */
  "thumb-sm", // 96 × 96
  /** Square, cover, WebP: thumbnails up to 160 px on screen. */
  "thumb-md", // 320 × 320
  /** Cover, WebP crops. */
  "card", // 800 × 600 (4:3)
  "card-wide", // 960 × 540 (16:9)
  "card-3x2", // 384 × 256
  "banner", // 1600 × 600 (8:3)
  "gallery", // 1400 × 1000
  /** Inside (never cropped), WebP, by width: see widthPreset. */
  "w480",
  "w960",
  "w1280",
  "w1600",
  "w1920",
  "w2560",
  /** Logos in the app: inside, WebP. */
  "logo", // 200 × 200
  "logo-wide", // 600 × 200
  /** Email: PNG or JPEG only (Outlook and Gmail don't render WebP). */
  "email-logo", // 600 × 240 inside, PNG
  "email-logo-jpg", // the same, JPEG
  "email-icon", // 144 × 144 inside, PNG
  "email-footer", // 1200 wide, PNG
  "email-footer-jpg", // the same, JPEG
  "email-callout", // 1160 × 480 cover, JPEG, darkened
  /** Sharing and app icons. */
  "og", // 1200 × 630 cover, JPEG
  "og-logo", // inside 1200 × 630 on white, JPEG
  "icon-192", // PNG
  "icon-512", // PNG
] as const;

export type AssetPreset = (typeof ASSET_PRESETS)[number];

/** `url` with the preset asked for: `?key=` or `&key=`. */
export function withPreset(url: string, preset: AssetPreset): string {
  return `${url}${url.includes("?") ? "&" : "?"}key=${preset}`;
}

/** A Directus asset at a preset. */
export function assetImageUrl(directusUrl: string, fileId: string, preset: AssetPreset): string {
  return `${directusUrl}/assets/${fileId}?key=${preset}`;
}

/** The full-width presets, smallest first. */
export const WIDTH_PRESETS = [480, 960, 1280, 1600, 1920, 2560] as const;

/** The smallest full-width preset at least `px` wide, else the largest. */
export function widthPreset(px: number): AssetPreset {
  const w = WIDTH_PRESETS.find((p) => p >= px) ?? WIDTH_PRESETS[WIDTH_PRESETS.length - 1]!;
  return `w${w}` as AssetPreset;
}

/**
 * An email header or footer image: JPEG stays JPEG, anything else (PNG, and an
 * older WebP, SVG or GIF) becomes a PNG, so clear parts stay clear.
 */
export function emailImagePreset(kind: "logo" | "footer", type: string | null | undefined): AssetPreset {
  const jpeg = /^image\/p?jpe?g$/i.test(type ?? "");
  return kind === "logo" ? (jpeg ? "email-logo-jpg" : "email-logo") : jpeg ? "email-footer-jpg" : "email-footer";
}

type FileRef = string | { id?: string | null } | null | undefined;

/**
 * The file id of a community's mark: its square icon first, then its logo.
 * The header and the switcher draw it small, where a wide logo shrinks to a
 * sliver and the icon reads. Directus may return a file as its id or expanded.
 */
export function orgMarkFileId(settings: { icon?: FileRef; logo?: FileRef } | null | undefined): string | null {
  const file = settings?.icon || settings?.logo;
  if (!file) return null;
  return (typeof file === "string" ? file : file.id) || null;
}
