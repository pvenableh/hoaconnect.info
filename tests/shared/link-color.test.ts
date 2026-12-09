import { describe, expect, it } from "vitest";
import { contrastRatio, pickLinkColor } from "#core/shared/color-contrast";

const BLUE = "#3b82f6";

describe("pickLinkColor (P8): accent, else primary, else the default blue, at 4.5:1 on the body", () => {
  it("1033's #c9a96e accent fails on white, so the primary #454545 is used", () => {
    expect(contrastRatio("#c9a96e", "#ffffff")!).toBeLessThan(4.5);
    expect(pickLinkColor({ accent: "#c9a96e", primary: "#454545" }, "#ffffff", BLUE)).toBe("#454545");
  });
  it("a passing accent wins over the primary", () => {
    expect(pickLinkColor({ accent: "#1d4ed8", primary: "#454545" }, "#ffffff", BLUE)).toBe("#1d4ed8");
  });
  it("when neither passes, the default blue", () => {
    expect(pickLinkColor({ accent: "#c9a96e", primary: "#f5d58a" }, "#ffffff", BLUE)).toBe(BLUE);
  });
  it("missing or non-hex candidates are skipped", () => {
    expect(pickLinkColor({ accent: null, primary: "#454545" }, "#ffffff", BLUE)).toBe("#454545");
    expect(pickLinkColor({ accent: "red", primary: undefined }, "#ffffff", BLUE)).toBe(BLUE);
  });
  it("the limit is 4.5 inclusive of the background it is measured on", () => {
    // #767676 on white is 4.54:1; #777777 is 4.48:1
    expect(pickLinkColor({ accent: "#767676" }, "#ffffff", BLUE)).toBe("#767676");
    expect(pickLinkColor({ accent: "#777777" }, "#ffffff", BLUE)).toBe(BLUE);
  });
});
