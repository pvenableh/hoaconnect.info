/** The Header image at the top of the app: which pictures turn over, and for which mode. */
import { describe, expect, it } from "vitest";
import { headerImageUrl, inkFor, parseHeaderImageFile, singleInk } from "#core/shared/branding/header-image";

const px = (...p: number[][]) => Uint8Array.from(p.flat());
const CLEAR = [0, 0, 0, 0], WHITE = [255, 255, 255, 255], BLACK = [10, 10, 10, 255], RED = [200, 20, 20, 255];

describe("singleInk", () => {
  it("knows an all-white and an all-black mark on a clear ground, soft edges aside", () => {
    expect(singleInk(px(CLEAR, WHITE, [90, 90, 90, 80], WHITE))).toBe("white");
    expect(singleInk(px(CLEAR, BLACK, BLACK))).toBe("black");
  });
  it("leaves alone one with color, with both inks, with no clear ground, or with nothing in it", () => {
    for (const image of [px(CLEAR, WHITE, RED), px(CLEAR, WHITE, BLACK), px(WHITE, WHITE, WHITE), px(CLEAR, CLEAR), px()]) expect(singleInk(image)).toBeNull();
  });
});

describe("inkFor", () => {
  it("turns a mark over only where it would vanish", () => {
    expect([inkFor("white", "light"), inkFor("white", "dark"), inkFor("black", "dark"), inkFor("black", "light"), inkFor(null, "light")]).toEqual(["black", null, "white", null, null]);
  });
});

describe("its address", () => {
  it("names the community, the mode and the file, and reads back", () => {
    expect(headerImageUrl("elm", "dark", "f1")).toBe("/api/header-image/elm/on-dark.png?v=f1");
    expect([parseHeaderImageFile("on-light.png"), parseHeaderImageFile("on-dark.png"), parseHeaderImageFile("dark.png")]).toEqual(["light", "dark", null]);
  });
});
