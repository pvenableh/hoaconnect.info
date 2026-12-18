import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { imageTone } from "../../core/server/utils/image-optimize";

const solid = (r: number, g: number, b: number) =>
  sharp({ create: { width: 200, height: 120, channels: 3, background: { r, g, b } } }).jpeg().toBuffer();

describe("imageTone", () => {
  it("calls a dark photo dark", async () => {
    expect(await imageTone(await solid(20, 24, 40))).toBe("dark");
  });
  it("calls a light photo light", async () => {
    expect(await imageTone(await solid(235, 230, 220))).toBe("light");
  });
  it("judges the top and bottom thirds, not the middle", async () => {
    // Light bands top and bottom around a black middle: floating controls sit on the light.
    const band = await sharp({ create: { width: 200, height: 40, channels: 3, background: "#f2f2f2" } }).png().toBuffer();
    const middle = await sharp({ create: { width: 200, height: 40, channels: 3, background: "#000" } }).png().toBuffer();
    const img = await sharp({ create: { width: 200, height: 120, channels: 3, background: "#000" } })
      .composite([{ input: band, top: 0, left: 0 }, { input: middle, top: 40, left: 0 }, { input: band, top: 80, left: 0 }])
      .jpeg()
      .toBuffer();
    expect(await imageTone(img)).toBe("light");
  });
  it("flattens transparency onto white", async () => {
    const clear = await sharp({ create: { width: 50, height: 50, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    expect(await imageTone(clear)).toBe("light");
  });
  it("returns null for bytes that are not an image", async () => {
    expect(await imageTone(Buffer.from("not an image"))).toBeNull();
  });
});
