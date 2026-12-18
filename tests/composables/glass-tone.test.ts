// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { adaptOff, toneFromStack } from "#core/app/composables/useGlassTone";
import { decisionFileOut } from "#core/shared/decisions/files";
import { ideaImagesOut } from "#core/shared/ideas/view";
import { coverOut } from "#core/server/utils/page-reads";

const none = () => false;

describe("adaptOff", () => {
  it("is on by default", () => expect(adaptOff(document.createElement("html"), none)).toBe(false));
  it("is off for each fallback and the person's switch", () => {
    const h = () => document.createElement("html");
    const adapt = h(); adapt.dataset.adapt = "off";
    const solid = h(); solid.dataset.glass = "solid";
    const attr = h(); attr.setAttribute("data-a11y-solid", "");
    const lite = h(); lite.classList.add("lite");
    for (const el of [adapt, solid, attr, lite]) expect(adaptOff(el, none)).toBe(true);
    expect(adaptOff(h(), (q) => q.includes("transparency"))).toBe(true);
    expect(adaptOff(h(), (q) => q.includes("contrast"))).toBe(true);
  });
});

describe("toneFromStack", () => {
  it("reads the first tone under the control, skipping the control itself", () => {
    const pane = document.createElement("nav");
    const photo = document.createElement("div"); photo.dataset.tone = "dark";
    const img = document.createElement("img"); photo.append(img);
    const inner = document.createElement("span"); pane.append(inner);
    expect(toneFromStack([inner, img, document.body], pane)).toBe("dark");
    expect(toneFromStack([inner, document.body], pane)).toBeNull();
  });
  it("ignores an unknown tone", () => {
    const pane = document.createElement("nav");
    const photo = document.createElement("div"); photo.dataset.tone = "grey";
    expect(toneFromStack([photo], pane)).toBeNull();
  });
});

describe("tone reaches the view models", () => {
  it("decision, idea and page covers", () => {
    expect(decisionFileOut({ id: "a", tone: "light" })?.tone).toBe("light");
    expect(decisionFileOut({ id: "a" })?.tone).toBeNull();
    expect(ideaImagesOut([{ sort: 1, directus_files_id: { id: "f", tone: "dark" } }])[0]?.tone).toBe("dark");
    expect(coverOut({ id: "c", tone: "dark" })?.tone).toBe("dark");
    expect(coverOut("c")?.tone).toBeNull();
  });
});
