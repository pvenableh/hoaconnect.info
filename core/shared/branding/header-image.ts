/**
 * The Header image at the top of the app (`block_settings.header_image`). Pure.
 *
 * A wordmark is often one color on a clear ground, all white or all black, and
 * vanishes in one of the two modes. Such an image is turned over for that mode;
 * one with any color, or with no clear parts, is always shown as it is.
 * Drawn by /api/header-image/{slug}/{on-light|on-dark}.png.
 */

/** The ground it is drawn on: the app in light mode, or in dark. */
export type HeaderGround = "light" | "dark";

/** `v` is the file, so a new image shows at once. */
export const headerImageUrl = (slug: string, ground: HeaderGround, fileId: string): string =>
  `/api/header-image/${encodeURIComponent(slug)}/on-${ground}.png?v=${encodeURIComponent(fileId)}`;

export function parseHeaderImageFile(file: string): HeaderGround | null {
  const m = /^on-(light|dark)\.png$/.exec(file);
  return m ? (m[1] as HeaderGround) : null;
}

/** "white" or "black" when every solid pixel is, on a clear ground; else null. `rgba` is 4 bytes a pixel. */
export function singleInk(rgba: Uint8Array): "white" | "black" | null {
  let solid = 0, white = 0, black = 0, clear = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3]!;
    if (a < 16) clear++;
    if (a < 160) continue; // a soft edge is no colour of its own
    solid++;
    const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!;
    if (Math.min(r, g, b) >= 225) white++;
    else if (Math.max(r, g, b) <= 48) black++;
  }
  // Without a clear ground it is a picture, and a box of one colour behind it is part of it.
  if (!solid || clear < (rgba.length / 4) * 0.05) return null;
  if (white >= solid * 0.99) return "white";
  return black >= solid * 0.99 ? "black" : null;
}

/** The ink to draw it in on `ground`; null draws it as it is. */
export function inkFor(own: "white" | "black" | null, ground: HeaderGround): "white" | "black" | null {
  if (own === "white" && ground === "light") return "black";
  return own === "black" && ground === "dark" ? "white" : null;
}
