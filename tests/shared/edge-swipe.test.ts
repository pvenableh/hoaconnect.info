/**
 * The phone's swipe-back (core/shared/nav/edge-swipe.ts): where it runs, where
 * it goes, and when a release counts.
 */
import { describe, it, expect } from "vitest";
import { dragAxis, edgeSwipeAllowed, shouldCommit, swipeTarget } from "#core/shared/nav/edge-swipe";

const phone = { ios: false, standalone: false, reducedMotion: false, compact: true, coarse: true };

describe("where the swipe runs", () => {
  it("runs on a phone held by a finger", () => {
    expect(edgeSwipeAllowed(phone)).toBe(true);
  });
  it("leaves iPhone and iPad to the system's own edge swipe, which a page cannot turn off", () => {
    expect(edgeSwipeAllowed({ ...phone, ios: true })).toBe(false);
  });
  it("leaves an installed web app, reduced motion, wider screens and a mouse alone", () => {
    expect(edgeSwipeAllowed({ ...phone, standalone: true })).toBe(false);
    expect(edgeSwipeAllowed({ ...phone, reducedMotion: true })).toBe(false);
    expect(edgeSwipeAllowed({ ...phone, compact: false })).toBe(false);
    expect(edgeSwipeAllowed({ ...phone, coarse: false })).toBe(false);
  });
});

describe("where it goes", () => {
  it("goes where the back capsule points, through history when that is the entry behind", () => {
    expect(swipeTarget("/acme/admin/requests", "/acme/admin/requests")).toEqual({ kind: "history" });
    expect(swipeTarget("/acme/admin/requests", "/acme/admin/requests?tab=open")).toEqual({ kind: "history" });
  });
  it("goes up, not back, when the page was reached some other way (a link, a cold load)", () => {
    expect(swipeTarget("/acme/admin/requests", "/acme/home")).toEqual({ kind: "push", to: "/acme/admin/requests" });
    expect(swipeTarget("/acme/admin/requests", null)).toEqual({ kind: "push", to: "/acme/admin/requests" });
  });
  it("is the browser's Back with no back target, and nowhere with neither", () => {
    expect(swipeTarget(null, "/acme/home")).toEqual({ kind: "history" });
    expect(swipeTarget(null, null)).toBeNull();
  });
});

describe("a release", () => {
  it("goes back past a third of the screen, or on a flick that has moved a little", () => {
    expect(shouldCommit(140, 390, 0)).toBe(true);
    expect(shouldCommit(100, 390, 0.1)).toBe(false);
    expect(shouldCommit(40, 390, 0.8)).toBe(true);
    expect(shouldCommit(10, 390, 2)).toBe(false);
    expect(shouldCommit(0, 390, 2)).toBe(false);
  });
});

describe("the drag's axis", () => {
  it("waits for 10px, then is ours only when it runs right more than up or down", () => {
    expect(dragAxis(6, 3)).toBeNull();
    expect(dragAxis(14, 4)).toBe("x");
    expect(dragAxis(8, 16)).toBe("y");
    expect(dragAxis(-14, 2)).toBe("y");
  });
});
