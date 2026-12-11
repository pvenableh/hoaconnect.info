import { describe, expect, it } from "vitest";
import { TITLE_COLLAPSE_AT, TITLE_RESTORE_AT, nextTitleCollapsed } from "../../core/shared/nav/title-collapse";

describe("nextTitleCollapsed (Earnest's thresholds)", () => {
  it("collapses past 28px and restores under 12px", () => {
    expect(TITLE_COLLAPSE_AT).toBe(28);
    expect(TITLE_RESTORE_AT).toBe(12);
    expect(nextTitleCollapsed(false, 28)).toBe(false);
    expect(nextTitleCollapsed(false, 29)).toBe(true);
    expect(nextTitleCollapsed(true, 12)).toBe(true);
    expect(nextTitleCollapsed(true, 11)).toBe(false);
  });

  it("holds its state between the two, so a parked page cannot flicker", () => {
    for (const y of [12, 20, 28]) {
      expect(nextTitleCollapsed(false, y)).toBe(false);
      expect(nextTitleCollapsed(true, y)).toBe(true);
    }
  });
});
