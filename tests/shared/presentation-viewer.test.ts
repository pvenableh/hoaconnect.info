/**
 * The presentation viewer's arithmetic (docs/spec-meeting-presentations.md):
 * `?slide=n`, the keys, which images load now, and the image URL.
 */
import { describe, it, expect } from "vitest";
import {
  SLIDE_IMAGE_WIDTHS,
  slideImageUrl,
  slideImageWidth,
  slideIndexFromQuery,
  slideLoading,
  slideQueryFor,
  viewerKeyAction,
  viewerTarget,
} from "#core/shared/presentations/viewer";

describe("?slide=n", () => {
  it("opens at that slide, counted from 1", () => {
    expect(slideIndexFromQuery("1", 12)).toBe(0);
    expect(slideIndexFromQuery("7", 12)).toBe(6);
    expect(slideIndexFromQuery(["3", "9"], 12)).toBe(2);
  });

  it("stays inside the deck", () => {
    expect(slideIndexFromQuery("99", 12)).toBe(11);
    expect(slideIndexFromQuery("0", 12)).toBe(0);
    expect(slideIndexFromQuery("5", 0)).toBe(0);
  });

  it("anything that is not a whole number is the first slide", () => {
    for (const raw of [undefined, null, "", "abc", "-2", "2.5", "1e3", 4, {}]) {
      expect(slideIndexFromQuery(raw, 12)).toBe(0);
    }
  });

  it("the first slide carries no query; the rest are 1-based", () => {
    expect(slideQueryFor(0)).toBeUndefined();
    expect(slideQueryFor(6)).toBe("7");
    expect(slideIndexFromQuery(slideQueryFor(6), 12)).toBe(6);
  });
});

describe("keys", () => {
  const key = (k: string, mods: Record<string, boolean> = {}) => viewerKeyAction({ key: k, ...mods });

  it("arrows, Space and Page keys move; Home and End jump; F is full screen", () => {
    expect(key("ArrowRight")).toBe("next");
    expect(key(" ")).toBe("next");
    expect(key("PageDown")).toBe("next");
    expect(key("ArrowLeft")).toBe("prev");
    expect(key("PageUp")).toBe("prev");
    expect(key(" ", { shiftKey: true })).toBe("prev");
    expect(key("Home")).toBe("first");
    expect(key("End")).toBe("last");
    expect(key("f")).toBe("fullscreen");
    expect(key("F", { shiftKey: true })).toBe("fullscreen");
    expect(key("r")).toBe("reveal");
    expect(key("R", { shiftKey: true })).toBe("reveal");
  });

  it("leaves Esc and everything else alone", () => {
    for (const k of ["Escape", "Enter", "Tab", "a"]) expect(key(k)).toBeNull();
  });

  it("leaves the browser's own shortcuts alone", () => {
    expect(key("f", { metaKey: true })).toBeNull();
    expect(key("r", { ctrlKey: true })).toBeNull();
    expect(key("ArrowLeft", { altKey: true })).toBeNull();
    expect(key("ArrowRight", { ctrlKey: true })).toBeNull();
  });

  it("moves without wrapping: the deck ends", () => {
    expect(viewerTarget("next", 0, 3)).toBe(1);
    expect(viewerTarget("next", 2, 3)).toBe(2);
    expect(viewerTarget("prev", 0, 3)).toBe(0);
    expect(viewerTarget("prev", 2, 3)).toBe(1);
    expect(viewerTarget("first", 2, 3)).toBe(0);
    expect(viewerTarget("last", 0, 3)).toBe(2);
    expect(viewerTarget("fullscreen", 1, 3)).toBe(1);
    expect(viewerTarget("reveal", 1, 3)).toBe(1);
    expect(viewerTarget("next", 0, 0)).toBe(0);
    expect(viewerTarget("last", 0, 0)).toBe(0);
  });
});

describe("images", () => {
  it("the active slide and the next load now, the rest lazily", () => {
    expect([0, 1, 2, 3].map((i) => slideLoading(i, 0))).toEqual(["eager", "eager", "lazy", "lazy"]);
    expect([0, 1, 2, 3].map((i) => slideLoading(i, 2))).toEqual(["lazy", "lazy", "eager", "eager"]);
  });

  it("asks for the smallest step that covers the screen, and never more than the largest", () => {
    expect(slideImageWidth(375, 1)).toBe(480);
    expect(slideImageWidth(375, 3)).toBe(1280);
    expect(slideImageWidth(1440, 1)).toBe(1600);
    expect(slideImageWidth(1920, 1)).toBe(1920);
    expect(slideImageWidth(1920, 2)).toBe(2560);
    expect(slideImageWidth(0)).toBe(480);
    expect(slideImageWidth(Number.NaN, Number.NaN)).toBe(480);
    expect(slideImageWidth(1000, 9)).toBe(2560);
  });

  it("goes through the asset proxy at the full-width preset for a step of the ladder", () => {
    expect(slideImageUrl("f1", 1280)).toBe("/api/directus/assets/f1?key=w1280");
    expect(slideImageUrl("f1", 1000)).toBe("/api/directus/assets/f1?key=w1280");
    for (const w of [1, 500, 1999, 9999]) {
      const asked = Number(new URLSearchParams(slideImageUrl("f1", w).split("?")[1]).get("key")!.slice(1));
      expect(SLIDE_IMAGE_WIDTHS).toContain(asked);
    }
  });
});
