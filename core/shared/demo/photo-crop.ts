/**
 * A crop of a demo photo, made here with sharp rather than asked of Directus:
 * Directus serves only its named image presets (core/shared/asset-url.ts), and
 * a seed's crops (1600 × 900, 1600 × 1067, 1200 × 1200, JPEG) aren't among
 * them. Server only: the demo seed runs in a Nitro route and in scripts.
 */
export interface PhotoCrop {
  width: number;
  height: number;
}

/** The photo cropped to cover `crop`, EXIF orientation applied, as a JPEG at quality 80. */
export async function cropPhoto(bytes: Uint8Array, crop: PhotoCrop): Promise<Uint8Array> {
  const { default: sharp } = await import("sharp");
  const out = await sharp(bytes, { failOn: "none" })
    .rotate()
    .resize(crop.width, crop.height, { fit: "cover" })
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer();
  return new Uint8Array(out);
}
