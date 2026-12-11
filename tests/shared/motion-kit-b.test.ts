import { describe, it, expect } from "vitest";
import {
  sharedElementPlan,
  sheetDragOffset,
  sheetDetentRelease,
  swipeIntent,
  swipeOffset,
  swipeSettle,
  largeTitleProgress,
  cardCommitDistance,
  cardSwipeRelease,
  cardInEdgeZone,
  cardTilt,
  peekPose,
  rubberBand,
} from "#core/shared/motion";

const a = { x: 10, y: 20, width: 100, height: 40 };
const b = { x: 50, y: 80, width: 300, height: 200 };

describe("sharedElementPlan", () => {
  it("starts the destination at the source's box", () => {
    const p = sharedElementPlan(a, b, false);
    expect(p.animate).toBe(true);
    expect(p.from).toEqual({ dx: -40, dy: -60, sx: 100 / 300, sy: 40 / 200 });
    expect(p.duration).toBeGreaterThanOrEqual(0.18);
    expect(p.duration).toBeLessThanOrEqual(0.32);
  });
  it("is a no-op under reduced motion, or with no box", () => {
    expect(sharedElementPlan(a, b, true).animate).toBe(false);
    expect(sharedElementPlan(null, b, false).animate).toBe(false);
    expect(sharedElementPlan(a, { ...b, width: 0 }, false).animate).toBe(false);
  });
});

describe("sheet drag", () => {
  it("tracks down 1:1 and rubber-bands up", () => {
    expect(sheetDragOffset(80)).toBe(80);
    // iOS rubber band against an 800 px dimension: 800 * (1 - 1 / (100 * 0.55 / 800 + 1)).
    expect(sheetDragOffset(-100)).toBeCloseTo(-51.46, 1);
    expect(sheetDragOffset(-100, 400)).toBeCloseTo(rubberBand(-100, 400));
  });
  it("settles large at medium on a short pull, when medium differs", () => {
    expect(sheetDetentRelease({ from: "large", offset: 140, velocity: 0, canMedium: true })).toBe("medium");
    expect(sheetDetentRelease({ from: "large", offset: 140, velocity: 0, canMedium: false })).toBe("dismiss");
  });
  it("skips medium on a long pull or a fling", () => {
    expect(sheetDetentRelease({ from: "large", offset: 300, velocity: 0, canMedium: true })).toBe("dismiss");
    expect(sheetDetentRelease({ from: "large", offset: 40, velocity: 1.8, canMedium: true })).toBe("dismiss");
  });
  it("stays put short of every threshold", () => {
    expect(sheetDetentRelease({ from: "large", offset: 60, velocity: 0.1, canMedium: true })).toBe("large");
    expect(sheetDetentRelease({ from: "medium", offset: 60, velocity: 0.1, canMedium: true })).toBe("medium");
    expect(sheetDetentRelease({ from: "medium", offset: -40, velocity: -0.1, canMedium: true })).toBe("medium");
  });
  it("dismisses from medium and raises back to large", () => {
    expect(sheetDetentRelease({ from: "medium", offset: 120, velocity: 0, canMedium: true })).toBe("dismiss");
    expect(sheetDetentRelease({ from: "medium", offset: -80, velocity: 0, canMedium: true })).toBe("large");
    expect(sheetDetentRelease({ from: "medium", offset: -20, velocity: -0.9, canMedium: true })).toBe("large");
  });
});

describe("swipe row", () => {
  it("locks to swipe or scroll by dominant axis", () => {
    expect(swipeIntent(3, 2)).toBe("undecided");
    expect(swipeIntent(-14, 3)).toBe("swipe");
    expect(swipeIntent(2, 16)).toBe("scroll");
  });
  it("follows the finger to the actions, resists beyond", () => {
    expect(swipeOffset(-40, 0, 88)).toBe(-40);
    expect(swipeOffset(-200, 0, 88)).toBeGreaterThan(-200);
    expect(swipeOffset(-200, 0, 88)).toBeLessThan(-88);
    expect(swipeOffset(60, 0, 88)).toBeLessThan(60 * 0.2);
  });
  it("opens past 40% or on a flick, closes on a flick back", () => {
    expect(swipeSettle({ offset: -50, velocity: 0, actionWidth: 88, wasOpen: false })).toBe(true);
    expect(swipeSettle({ offset: -20, velocity: 0, actionWidth: 88, wasOpen: false })).toBe(false);
    expect(swipeSettle({ offset: -20, velocity: -0.8, actionWidth: 88, wasOpen: false })).toBe(true);
    expect(swipeSettle({ offset: -60, velocity: 0.8, actionWidth: 88, wasOpen: true })).toBe(false);
  });
});

describe("largeTitleProgress", () => {
  it("scrubs 0..1 over the range", () => {
    expect(largeTitleProgress(0, 56, false)).toBe(0);
    expect(largeTitleProgress(28, 56, false)).toBe(0.5);
    expect(largeTitleProgress(500, 56, false)).toBe(1);
  });
  it("snaps instead of scrubbing under reduced motion", () => {
    expect(largeTitleProgress(20, 56, true)).toBe(0);
    expect(largeTitleProgress(30, 56, true)).toBe(1);
  });
});

describe("card stack", () => {
  const w = 375; // commit distance min(131.25, 120) = 120

  it("caps the commit distance", () => {
    expect(cardCommitDistance(200)).toBeCloseTo(70);
    expect(cardCommitDistance(w)).toBe(120);
  });
  it("commits past the distance: right is do, left is later", () => {
    expect(cardSwipeRelease({ dx: 125, velocity: 0, width: w })).toBe("do");
    expect(cardSwipeRelease({ dx: -125, velocity: 0, width: w })).toBe("later");
  });
  it("commits on a flick with enough travel in the same direction", () => {
    expect(cardSwipeRelease({ dx: 40, velocity: 0.6, width: w })).toBe("do");
    expect(cardSwipeRelease({ dx: -40, velocity: -0.6, width: w })).toBe("later");
    expect(cardSwipeRelease({ dx: 20, velocity: 1.2, width: w })).toBe("return");
    expect(cardSwipeRelease({ dx: 40, velocity: -0.8, width: w })).toBe("return");
  });
  it("returns below both thresholds", () => {
    expect(cardSwipeRelease({ dx: 80, velocity: 0.2, width: w })).toBe("return");
    expect(cardSwipeRelease({ dx: -80, velocity: -0.2, width: w })).toBe("return");
    expect(cardSwipeRelease({ dx: 0, velocity: 0, width: w })).toBe("return");
  });
  it("never commits a direction flagged off", () => {
    expect(cardSwipeRelease({ dx: 200, velocity: 2, width: w, canCommitRight: false })).toBe("return");
    expect(cardSwipeRelease({ dx: -200, velocity: -2, width: w, canCommitLeft: false })).toBe("return");
    expect(cardSwipeRelease({ dx: 200, velocity: 2, width: w, canCommitLeft: false })).toBe("do");
  });
  it("ignores pointerdowns in either edge's dead zone", () => {
    expect(cardInEdgeZone(10, w)).toBe(true);
    expect(cardInEdgeZone(w - 10, w)).toBe(true);
    expect(cardInEdgeZone(40, w)).toBe(false);
    expect(cardInEdgeZone(w - 40, w)).toBe(false);
  });
  it("tilts dx / 22, clamped to 8 degrees, none under reduced motion", () => {
    expect(cardTilt(44, false)).toBeCloseTo(2);
    expect(cardTilt(1000, false)).toBe(8);
    expect(cardTilt(-1000, false)).toBe(-8);
    expect(cardTilt(100, true)).toBe(0);
  });
  it("rests the peeks one and two slots down", () => {
    const one = peekPose(1, 0, false);
    const two = peekPose(2, 0, false);
    expect(one.scale).toBeCloseTo(0.95);
    expect(one.y).toBeCloseTo(12);
    expect(one.opacity).toBeCloseTo(1);
    expect(two.scale).toBeCloseTo(0.9);
    expect(two.y).toBeCloseTo(24);
    expect(two.opacity).toBeCloseTo(0.6);
  });
  it("moves each peek one slot up at full progress, and not at all under reduced motion", () => {
    const one = peekPose(1, 1, false);
    const two = peekPose(2, 1, false);
    expect(one.scale).toBeCloseTo(1);
    expect(one.y).toBeCloseTo(0);
    expect(two.scale).toBeCloseTo(0.95);
    expect(two.y).toBeCloseTo(12);
    expect(two.opacity).toBeCloseTo(1);
    expect(peekPose(1, 3, false).scale).toBeCloseTo(1);
    expect(peekPose(1, 1, true)).toEqual(peekPose(1, 0, false));
  });
  it("rubber-bands monotonically, below the dimension, ~ c * offset when small, and odd", () => {
    let prev = 0;
    for (let o = 10; o <= 5000; o += 10) {
      const r = rubberBand(o, 400);
      expect(r).toBeGreaterThan(prev);
      expect(r).toBeLessThan(400);
      prev = r;
    }
    expect(rubberBand(1, 800)).toBeCloseTo(0.55, 2);
    expect(rubberBand(4, 800, 0.3)).toBeCloseTo(1.2, 1);
    expect(rubberBand(-150, 600)).toBeCloseTo(-rubberBand(150, 600));
    expect(rubberBand(0, 600)).toBe(0);
  });
});
