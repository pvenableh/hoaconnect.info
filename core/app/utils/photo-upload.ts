/**
 * fitPhoto — make a phone photo fit an upload before it is sent.
 *
 * Every upload passes through a Vercel function, whose request body tops out
 * at 4.5 MB, so the upload routes cap a file at 4 MB (expense receipts, idea
 * photos, slide and decision images, support attachments, the Directus file
 * route). A phone camera's photo is often larger. Here a photo over the cap,
 * or of a type the route doesn't take (a HEIC from an iPhone), is redrawn as a
 * JPEG on white: its longest side at most 2560 px, then smaller and at a lower
 * quality until it fits. A PNG or WebP with see-through parts keeps its
 * transparency: a PNG is redrawn as a PNG, a WebP as a WebP. Where the picture
 * may be shown in an email (`emailSafe`), a see-through WebP becomes a PNG
 * instead, since Outlook and Gmail don't render WebP. EXIF orientation is applied while decoding, so the
 * picture stays the right way up.
 *
 * It never refuses anything itself. A file that isn't a photo, or a photo it
 * can't decode or can't get under the cap, comes back as it was (`status:
 * "failed"` for the photo), and the caller's own type and size checks then
 * give the message they always gave. Browser only: it needs a canvas.
 */

/** What one request may carry, with room under the host's 4.5 MB body limit. */
export const PHOTO_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

/** The longest side of a redrawn photo, then the smaller tries. */
export const PHOTO_FIT_STEPS: ReadonlyArray<{ maxEdge: number; quality: number }> = [
  { maxEdge: 2560, quality: 0.85 },
  { maxEdge: 2048, quality: 0.8 },
  { maxEdge: 1600, quality: 0.75 },
  { maxEdge: 1280, quality: 0.7 },
];

/** The image types every upload route takes; a redrawn photo is a JPEG. */
export const WEB_PHOTO_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];

/** Shown while a photo is redrawn. */
export const PREPARING_PHOTO = "Preparing photo…";

export interface PhotoFitOptions {
  /** The cap (bytes). Default 4 MB. */
  maxBytes?: number;
  /** The types the route takes. A photo of another type is redrawn even when small. Default: any. */
  types?: readonly string[];
  /** Never draw the longest side below this (a logo stays sharp); fail instead. Default: every step. */
  minEdge?: number;
  /**
   * The picture may be shown in an email: never redraw it as a WebP (Outlook
   * and Gmail don't render it), so a see-through WebP becomes a PNG. Leave
   * "image/webp" out of `types` too, to redraw a small WebP as well.
   */
  emailSafe?: boolean;
}

export interface PhotoFit {
  /** The file to send: the redrawn photo, or the one picked. */
  file: File;
  /** as-is: nothing to do (or not a photo). resized: redrawn to fit. failed: a photo that couldn't be made to fit. */
  status: "as-is" | "resized" | "failed";
}

// Raster photos a canvas can redraw. Not GIF (it would lose its frames) or SVG.
const PHOTO_TYPES = new Set(["image/jpeg", "image/jpg", "image/pjpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/avif"]);
const PHOTO_EXTENSIONS = /\.(jpe?g|png|webp|heic|heif|avif)$/i;

/** A photo the browser may be able to redraw (some phones send a HEIC with no type). */
export function isPhoto(file: Pick<File, "type" | "name">): boolean {
  const type = (file.type || "").toLowerCase();
  if (type) return PHOTO_TYPES.has(type);
  return PHOTO_EXTENSIONS.test(file.name || "");
}

/** Does the picked file need redrawing before it can be sent? */
export function needsFit(file: Pick<File, "type" | "name" | "size">, opts: PhotoFitOptions = {}): boolean {
  if (!isPhoto(file)) return false;
  const max = opts.maxBytes ?? PHOTO_UPLOAD_MAX_BYTES;
  if (file.size > max) return true;
  return !!opts.types && !opts.types.includes((file.type || "").toLowerCase());
}

type Decoded = { source: CanvasImageSource; width: number; height: number; close: () => void };

/** Decode with EXIF orientation applied; null if this browser can't read it. */
async function decode(file: File): Promise<Decoded | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Fall through: an <img> also reads what some bitmaps can't (and applies EXIF orientation).
    }
  }
  if (typeof Image === "undefined" || typeof URL?.createObjectURL !== "function") return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) return null;
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Of this image type, by its type, or by its name when the type is missing. */
function isType(file: Pick<File, "type" | "name">, mime: string, ext: RegExp): boolean {
  const type = (file.type || "").toLowerCase();
  return type ? type === mime : ext.test(file.name || "");
}
const isPng = (file: Pick<File, "type" | "name">) => isType(file, "image/png", /\.png$/i);
const isWebp = (file: Pick<File, "type" | "name">) => isType(file, "image/webp", /\.webp$/i);

/** What a photo is redrawn as. */
type FitFormat = "jpeg" | "png" | "webp";
const FORMAT_TYPE: Record<FitFormat, string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
const FORMAT_EXT: Record<FitFormat, string> = { jpeg: "jpg", png: "png", webp: "webp" };

/** The longest side of the copy read to look for clear pixels. */
const ALPHA_SAMPLE_EDGE = 512;

/** Does the picture have any clear or see-through pixel? Read from a small copy; false if it can't be read. */
function hasTransparency(image: Decoded): boolean {
  try {
    const scale = Math.min(1, ALPHA_SAMPLE_EDGE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.drawImage(image.source, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 3; i < data.length; i += 4) if (data[i]! < 255) return true;
    return false;
  } catch {
    return false;
  }
}

/** Redraw at most `maxEdge` on the longest side: a PNG or WebP keeping its clear parts, or a JPEG on white. */
async function draw(image: Decoded, maxEdge: number, quality: number, format: FitFormat): Promise<Blob | null> {
  const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  if (format === "jpeg") {
    // JPEG has no transparency: a PNG's clear parts become white, not black.
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(image.source, 0, 0, canvas.width, canvas.height);
  // PNG has no quality setting; JPEG and WebP take one.
  return await new Promise<Blob | null>((resolve) =>
    format === "png" ? canvas.toBlob(resolve, "image/png") : canvas.toBlob(resolve, FORMAT_TYPE[format], quality),
  );
}

/** What to redraw this photo as: see the note at the top. */
function fitFormat(file: File, image: Decoded, opts: PhotoFitOptions): FitFormat {
  if (!isPng(file) && !isWebp(file)) return "jpeg";
  const takes = (mime: string) => !opts.types || opts.types.includes(mime);
  if (!hasTransparency(image)) return "jpeg";
  if (isWebp(file) && !opts.emailSafe && takes("image/webp")) return "webp";
  return takes("image/png") ? "png" : "jpeg";
}

/** The photo, redrawn to fit the cap when it has to be; see the note at the top. */
export async function fitPhoto(file: File, opts: PhotoFitOptions = {}): Promise<PhotoFit> {
  if (!needsFit(file, opts)) return { file, status: "as-is" };
  const max = opts.maxBytes ?? PHOTO_UPLOAD_MAX_BYTES;
  const image = await decode(file);
  if (!image) return { file, status: "failed" };
  try {
    // A PNG or WebP with clear parts keeps them (a logo keeps its
    // see-through background): a WebP stays a WebP unless it may be emailed,
    // then it and a PNG become a PNG, when the route takes that type.
    const format = fitFormat(file, image, opts);
    for (const step of PHOTO_FIT_STEPS) {
      if (opts.minEdge && step.maxEdge < opts.minEdge && Math.max(image.width, image.height) > step.maxEdge) break;
      const blob = await draw(image, step.maxEdge, step.quality, format).catch(() => null);
      if (!blob) return { file, status: "failed" };
      if (blob.size <= max) {
        const name = `${(file.name || "photo").replace(/\.[^.]+$/, "")}.${FORMAT_EXT[format]}`;
        return { file: new File([blob], name, { type: FORMAT_TYPE[format], lastModified: file.lastModified }), status: "resized" };
      }
    }
    return { file, status: "failed" };
  } finally {
    image.close();
  }
}

/** The refusals, when a file still doesn't fit. */
export const PHOTO_TOO_BIG = "That photo is over 4 MB. Save a smaller copy and try again.";
export const FILE_TOO_BIG = "That file is over 4 MB. Save a smaller copy and try again.";

/**
 * The size check alone, for an upload that sends the file as picked: the
 * message when it is over the cap, else null. Checked in the browser because
 * the host refuses an oversized body before the route can say why.
 */
export function uploadSizeError(file: Pick<File, "type" | "name" | "size">, maxBytes = PHOTO_UPLOAD_MAX_BYTES): string | null {
  if (file.size <= maxBytes) return null;
  return isPhoto(file) ? PHOTO_TOO_BIG : FILE_TOO_BIG;
}

/**
 * fitPhoto, then the size check every upload shares: the file to send, or the
 * message to show when it is still over the cap (a photo that couldn't be
 * made to fit, or any other file over it). `preparing` is true while a photo
 * is redrawn, for the "Preparing photo…" line.
 */
export async function fitForUpload(
  file: File,
  opts: PhotoFitOptions & { preparing?: { value: boolean } } = {},
): Promise<{ file: File; error?: undefined } | { file?: undefined; error: string }> {
  const max = opts.maxBytes ?? PHOTO_UPLOAD_MAX_BYTES;
  let ready = file;
  if (needsFit(file, opts)) {
    if (opts.preparing) opts.preparing.value = true;
    try {
      ready = (await fitPhoto(file, opts)).file;
    } finally {
      if (opts.preparing) opts.preparing.value = false;
    }
  }
  const error = uploadSizeError({ type: file.type, name: file.name, size: ready.size }, max);
  if (error) return { error };
  return { file: ready };
}
