/**
 * Presentation slides: the kind registry, the one-thing-per-slide rule and
 * what a valid reorder is (docs/spec-meeting-presentations.md).
 */

import { describe, it, expect } from "vitest";
import {
  LIVE_SLIDE_KINDS,
  MAX_DECKS_PER_MEETING,
  MAX_IMPORT_PAGES,
  MAX_SLIDES_PER_DECK,
  SLIDE_KINDS,
  SLIDE_KIND_KEYS,
  isLiveSlideKind,
  isSlideKind,
  isValidSlideOrder,
  isValidSlideShape,
  slideShapeProblem,
} from "#core/shared/presentations/slides";

describe("the kind registry", () => {
  it("has image and poll, and none of the later kinds yet", () => {
    expect(SLIDE_KIND_KEYS).toEqual(["image", "poll"]);
  });

  it("gives every kind a label and an icon", () => {
    for (const key of SLIDE_KIND_KEYS) {
      expect(SLIDE_KINDS[key].label).not.toBe("");
      expect(SLIDE_KINDS[key].icon).toMatch(/^lucide:/);
    }
  });

  it("names a collection for every live kind and for no other", () => {
    for (const key of SLIDE_KIND_KEYS) {
      const def = SLIDE_KINDS[key];
      expect(def.collection === null).toBe(!def.live);
    }
    expect(SLIDE_KINDS.image.live).toBe(false);
    expect(SLIDE_KINDS.poll).toMatchObject({ live: true, collection: "hoa_polls" });
    expect(LIVE_SLIDE_KINDS).toEqual(["poll"]);
  });

  it("recognises its own keys only", () => {
    expect(isSlideKind("image")).toBe(true);
    expect(isSlideKind("poll")).toBe(true);
    expect(isSlideKind("decision")).toBe(false);
    expect(isSlideKind("toString")).toBe(false);
    expect(isSlideKind(null)).toBe(false);
    expect(isLiveSlideKind("poll")).toBe(true);
    expect(isLiveSlideKind("image")).toBe(false);
    expect(isLiveSlideKind("space_map")).toBe(false);
  });

  it("states the limits the routes check", () => {
    expect(MAX_SLIDES_PER_DECK).toBe(200);
    expect(MAX_DECKS_PER_MEETING).toBe(20);
    expect(MAX_IMPORT_PAGES).toBe(100);
  });
});

describe("a slide is exactly one thing", () => {
  it("an image slide has a file and no live_ref", () => {
    expect(slideShapeProblem({ kind: "image", file: "f1", live_ref: null })).toBeNull();
    expect(slideShapeProblem({ kind: "image", file: { id: "f1" } })).toBeNull();
    expect(slideShapeProblem({ kind: "image", file: null })).toBe("file_required");
    expect(slideShapeProblem({ kind: "image" })).toBe("file_required");
    expect(slideShapeProblem({ kind: "image", file: "f1", live_ref: "p1" })).toBe("live_ref_not_allowed");
  });

  it("a live slide has a live_ref and no file", () => {
    expect(slideShapeProblem({ kind: "poll", live_ref: "p1", file: null })).toBeNull();
    expect(slideShapeProblem({ kind: "poll", live_ref: null })).toBe("live_ref_required");
    expect(slideShapeProblem({ kind: "poll", live_ref: "  " })).toBe("live_ref_required");
    expect(slideShapeProblem({ kind: "poll", live_ref: "p1", file: "f1" })).toBe("file_not_allowed");
  });

  it("a slide with neither, or of no known kind, is refused", () => {
    expect(isValidSlideShape({ kind: "poll" })).toBe(false);
    expect(isValidSlideShape({ kind: "image" })).toBe(false);
    expect(slideShapeProblem({ kind: "decision", live_ref: "d1" })).toBe("unknown_kind");
    expect(slideShapeProblem({ kind: undefined, file: "f1" })).toBe("unknown_kind");
  });

  it("an empty string is not a file or a reference", () => {
    expect(slideShapeProblem({ kind: "image", file: "" })).toBe("file_required");
    expect(slideShapeProblem({ kind: "image", file: "f1", live_ref: "" })).toBeNull();
  });
});

describe("a reorder names exactly the deck's slides, once each", () => {
  const deck = ["a", "b", "c"];

  it("accepts any permutation, and the same order", () => {
    expect(isValidSlideOrder(["c", "a", "b"], deck)).toBe(true);
    expect(isValidSlideOrder(["a", "b", "c"], deck)).toBe(true);
  });

  it("accepts an empty order for an empty deck only", () => {
    expect(isValidSlideOrder([], [])).toBe(true);
    expect(isValidSlideOrder([], deck)).toBe(false);
  });

  it("refuses a missing slide", () => {
    expect(isValidSlideOrder(["a", "b"], deck)).toBe(false);
  });

  it("refuses a repeated slide, even at the right length", () => {
    expect(isValidSlideOrder(["a", "a", "b"], deck)).toBe(false);
    expect(isValidSlideOrder(["a", "b", "c", "c"], deck)).toBe(false);
  });

  it("refuses a slide of another deck", () => {
    expect(isValidSlideOrder(["a", "b", "x"], deck)).toBe(false);
    expect(isValidSlideOrder(["a", "b", "c", "x"], deck)).toBe(false);
  });

  it("refuses anything that is not a list of ids", () => {
    expect(isValidSlideOrder(null, deck)).toBe(false);
    expect(isValidSlideOrder("abc", deck)).toBe(false);
    expect(isValidSlideOrder(["a", "b", 3], deck)).toBe(false);
    expect(isValidSlideOrder({ length: 3 }, deck)).toBe(false);
  });
});
