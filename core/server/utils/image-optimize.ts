/**
 * Server-side image optimization for uploads + the manual per-file optimizer.
 * Uses `sharp` to shrink oversized photos.
 *
 * Output format:
 *   - 'auto' (DEFAULT, email-safe): re-encode to a format every email client
 *     renders. Images WITH transparency stay PNG (optimized); everything else
 *     becomes JPEG (mozjpeg). No WebP — Outlook desktop and Gmail don't render
 *     it, so anything that later lands in an email would break.
 *   - 'webp': smaller, but NOT email-safe. Opt-in only, surfaced in the UI with
 *     an explicit "doesn't display in Outlook/Gmail email" warning.
 *
 * Rules (both modes): SVG/GIF pass through untouched; the longest edge is capped
 * at MAX_EDGE (never upscales); the optimized bytes are used only if they're
 * actually smaller than the original.
 */
import sharp from "sharp";

const MAX_EDGE = Number(process.env.IMAGE_MAX_EDGE) || 2560;
const JPEG_QUALITY = Number(process.env.IMAGE_JPEG_QUALITY) || 82;
const WEBP_QUALITY = Number(process.env.IMAGE_WEBP_QUALITY) || 82;

const OPTIMIZABLE = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/tiff",
  "image/avif",
]);

export type OptimizeFormat = "auto" | "webp";

export interface OptimizedImage {
  bytes: Buffer;
  type: string;
  filename: string;
  optimized: boolean;
}

/** True for raster formats we can re-encode (SVG/GIF excluded). */
export function isOptimizableImage(type: string | undefined | null): boolean {
  return !!type && OPTIMIZABLE.has(type.toLowerCase());
}

function swapExt(filename: string, ext: string): string {
  return filename.replace(/\.(jpe?g|png|tiff?|avif|webp)$/i, "") + "." + ext;
}

/**
 * Optimize a single image buffer. Non-images / failures return the input as-is.
 * `format` picks the output codec — default 'auto' is email-safe (JPEG/PNG).
 */
export async function optimizeImageBuffer(
  bytes: Buffer,
  type: string,
  filename: string,
  opts?: {
    format?: OptimizeFormat;
    /**
     * Cap the long edge here instead of MAX_EDGE. A resize this asks for is
     * kept even when the re-encoded bytes come out larger (a floor plan's
     * stored size is a rule, not a saving).
     */
    maxEdge?: number;
  }
): Promise<OptimizedImage> {
  if (!isOptimizableImage(type)) {
    return { bytes, type, filename, optimized: false };
  }
  const format: OptimizeFormat = opts?.format === "webp" ? "webp" : "auto";

  try {
    const img = sharp(bytes, { failOn: "none" }).rotate(); // honor EXIF orientation
    const meta = await img.metadata();
    const longest = Math.max(meta.width || 0, meta.height || 0);
    const edge = opts?.maxEdge && opts.maxEdge > 0 ? opts.maxEdge : MAX_EDGE;

    let pipeline = img;
    if (longest > edge) {
      pipeline = pipeline.resize({
        width: edge,
        height: edge,
        fit: "inside",
        withoutEnlargement: true,
      });
    }

    let out: Buffer;
    let outType: string;
    let outName: string;

    if (format === "webp") {
      out = await pipeline.webp({ quality: WEBP_QUALITY }).toBuffer();
      outType = "image/webp";
      outName = swapExt(filename, "webp");
    } else if (meta.hasAlpha) {
      // Transparency must survive → optimized PNG (email-safe).
      out = await pipeline
        .png({ compressionLevel: 9, palette: true, quality: 82, effort: 7 })
        .toBuffer();
      outType = "image/png";
      outName = swapExt(filename, "png");
    } else {
      // No transparency → JPEG (email-safe, best general compression).
      out = await pipeline.jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer();
      outType = "image/jpeg";
      outName = swapExt(filename, "jpg");
    }

    // Only take the optimized version if it genuinely saves space.
    if (out.length < bytes.length || (opts?.maxEdge && longest > edge)) {
      return { bytes: out, type: outType, filename: outName, optimized: true };
    }
    return { bytes, type, filename, optimized: false };
  } catch (err) {
    console.warn(
      "[image-optimize] skipped (failed):",
      filename,
      (err as Error).message
    );
    return { bytes, type, filename, optimized: false };
  }
}

/**
 * An image's width and height in pixels as it displays (EXIF orientation
 * applied), or null when the bytes can't be read.
 */
export async function imageDimensions(bytes: Buffer): Promise<{ width: number; height: number } | null> {
  try {
    const meta = await sharp(bytes, { failOn: "none" }).metadata();
    if (!meta.width || !meta.height) return null;
    // Orientations 5 to 8 are quarter turns: the stored sides are swapped.
    const turned = (meta.orientation ?? 1) >= 5;
    return turned ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
  } catch {
    return null;
  }
}

export type ImageTone = "light" | "dark";

/** Relative luminance below this reads as a dark photo (floating controls go light). */
const DARK_BELOW = 0.4;

function linear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/**
 * Whether a photo is `light` or `dark` where floating controls sit: the top and
 * bottom thirds of the picture. Measured on a 64px thumbnail as the relative
 * luminance of those bands' mean colour; dark is below 0.4. Transparency is
 * flattened onto white. Null when the bytes can't be read.
 */
export async function imageTone(bytes: Buffer): Promise<ImageTone | null> {
  try {
    const { data, info } = await sharp(bytes, { failOn: "none" })
      .rotate()
      .resize({ width: 64, height: 64, fit: "inside" })
      .flatten({ background: "#ffffff" })
      .removeAlpha()
      .toColourspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    if (!width || !height) return null;
    const band = Math.max(1, Math.floor(height / 3));
    const sum: [number, number, number] = [0, 0, 0];
    let n = 0;
    const rows = [
      ...Array.from({ length: band }, (_, i) => i),
      ...Array.from({ length: band }, (_, i) => height - 1 - i),
    ];
    for (const y of rows) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 3;
        sum[0] += data[o] ?? 0;
        sum[1] += data[o + 1] ?? 0;
        sum[2] += data[o + 2] ?? 0;
        n++;
      }
    }
    const [r = 0, g = 0, b = 0] = sum.map((v) => v / n);
    const lum = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    return lum < DARK_BELOW ? "dark" : "light";
  } catch {
    return null;
  }
}
