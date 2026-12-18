// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { hasFinePointer, isChromiumUA, lensGeometry, lensOff, onGlassQueryChange } from "#core/app/composables/useGlassLens";

const none = () => false;
const full = () => {
  const h = document.createElement("html");
  h.dataset.glass = "full";
  return h;
};

describe("useGlassLens helpers", () => {
  it("detects Chromium only", () => {
    expect(isChromiumUA("Mozilla/5.0 AppleWebKit/537.36 Chrome/131.0 Safari/537.36")).toBe(true);
    expect(isChromiumUA("Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/18 Safari/605.1.15")).toBe(false);
    expect(isChromiumUA("Mozilla/5.0 Gecko/20100101 Firefox/130.0")).toBe(false);
  });
  it("bends only on a mouse device (hover and a fine pointer)", () => {
    expect(hasFinePointer((q) => q === "(hover: hover) and (pointer: fine)")).toBe(true);
    expect(hasFinePointer(none)).toBe(false);
  });
  it("is on for Full and off for Simple, Solid and each fallback", () => {
    expect(lensOff(full(), none)).toBe(false);
    for (const mode of ["simple", "solid"]) {
      const h = full();
      h.dataset.glass = mode;
      expect(lensOff(h, none)).toBe(true);
    }
    const attr = full(); attr.setAttribute("data-a11y-solid", "");
    const lite = full(); lite.classList.add("lite");
    expect(lensOff(attr, none)).toBe(true);
    expect(lensOff(lite, none)).toBe(true);
    expect(lensOff(full(), (q) => q.includes("transparency"))).toBe(true);
    expect(lensOff(full(), (q) => q.includes("contrast"))).toBe(true);
  });
  it("sizes the capsule geometry", () => {
    expect(lensGeometry(40, 40)).toEqual({ key: "40x40", radius: 20, edge: 16, scale: 22 });
    expect(lensGeometry(300, 56).radius).toBe(28);
  });
});

describe("onGlassQueryChange", () => {
  it("re-runs when Reduce Transparency or Increase Contrast changes, until cleaned up", () => {
    const lists = new Map<string, EventTarget>();
    const spy = vi.spyOn(window, "matchMedia").mockImplementation((q: string) => {
      if (!lists.has(q)) lists.set(q, new EventTarget());
      return lists.get(q) as unknown as MediaQueryList;
    });
    const cb = vi.fn();
    const off = onGlassQueryChange(cb);
    lists.get("(prefers-reduced-transparency: reduce)")!.dispatchEvent(new Event("change"));
    lists.get("(prefers-contrast: more)")!.dispatchEvent(new Event("change"));
    expect(cb).toHaveBeenCalledTimes(2);
    off();
    lists.get("(prefers-contrast: more)")!.dispatchEvent(new Event("change"));
    expect(cb).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});
