// @vitest-environment node
// cropPhoto (core/shared/demo/photo-crop.ts): a demo photo cropped with sharp,
// since Directus serves only its named image presets.
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { cropPhoto } from "../../core/shared/demo/photo-crop";

describe("cropPhoto", () => {
  it("crops to cover the box and returns a JPEG", async () => {
    const png = await sharp({ create: { width: 400, height: 200, channels: 3, background: "#336699" } }).png().toBuffer();
    const out = await cropPhoto(new Uint8Array(png), { width: 160, height: 90 });
    const meta = await sharp(out).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 160, 90]);
  });
});
