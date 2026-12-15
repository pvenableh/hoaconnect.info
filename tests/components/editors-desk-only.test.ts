/**
 * The editors on a phone (docs/plan-ux-rollout.md 2.8, W12.2): below 768 px the
 * community page editor, the site builder, the presentation, map and decision
 * editors show a read-only AppDeskOnly view with their away-from-desk verbs,
 * wired to the handlers the page already has; the editor itself stays at the
 * desk. Source-level checks: the branch is template-only.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");
const template = (src: string) => src.slice(src.indexOf("<template>"));
const script = (src: string) => src.slice(0, src.indexOf("<template>"));

function deskOnlyBlock(src: string): string {
  const t = template(src);
  const i = t.indexOf("<AppDeskOnly");
  expect(i).toBeGreaterThan(-1);
  const close = t.indexOf("</AppDeskOnly>", i);
  // A self-closing AppDeskOnly is just the line.
  const selfClose = t.indexOf("/>", i);
  return t.slice(i, close > -1 ? close : selfClose);
}

const files = {
  page: read("app/components/pages/CommunityPageEditorPage.vue"),
  site: read("app/components/pages/LandingBuilderPage.vue"),
  deck: read("app/components/pages/PresentationEditorPage.vue"),
  map: read("app/components/pages/SpaceMapEditorPage.vue"),
  decision: read("app/components/pages/DecisionEditorPage.vue"),
};

describe("the phone branch uses usePhoneLayout, never useMediaQuery", () => {
  for (const [name, src] of Object.entries(files)) {
    it(name, () => {
      expect(script(src)).toMatch(/const phone = usePhoneLayout\(\);/);
      expect(src).not.toMatch(/useMediaQuery/);
      expect(template(src)).toMatch(/<AppDeskOnly\s+v-(else-)?if="[^"]*phone"/);
    });
  }
});

describe("Community page editor", () => {
  const block = deskOnlyBlock(files.page);
  it("phone: Publish / Unpublish and the preview, no canvas", () => {
    expect(block).toContain('label="Edit this page on a computer"');
    expect(block).toContain('@click="publish"');
    expect(block).toContain('@click="unpublish"');
    expect(block).toContain("<PageBuilderPreview");
    expect(block).not.toContain("<LandingBuilderCanvas");
    expect(block).toMatch(/<AppButton[^>]*type="button"/);
  });
  it("unpublish asks first and saves through save()", () => {
    const fn = script(files.page).slice(script(files.page).indexOf("async function unpublish"));
    expect(fn).toMatch(/await confirm\(/);
    expect(fn).toMatch(/await save\("unpublish"\)/);
  });
  it("desk: the canvas after the phone branch; header buttons only at the desk", () => {
    const t = template(files.page);
    expect(t.indexOf("<LandingBuilderCanvas")).toBeGreaterThan(t.indexOf("</AppDeskOnly>"));
    expect(t).toContain('v-if="saved && !phone"');
  });
});

describe("Site builder", () => {
  const block = deskOnlyBlock(files.site);
  it("phone: View your site and the live preview, no canvas", () => {
    expect(block).toContain('label="Edit your site on a computer"');
    expect(block).toContain("<LandingBuilderPreview");
    expect(block).toContain(":href=\"`/${slug}`\"");
    expect(block).not.toContain("<LandingBuilderCanvas");
  });
  it("desk: the canvas after the phone branch", () => {
    const t = template(files.site);
    expect(t.indexOf("<LandingBuilderCanvas")).toBeGreaterThan(t.indexOf("</AppDeskOnly>"));
  });
});

describe("Presentation editor", () => {
  const block = deskOnlyBlock(files.deck);
  it("phone: the slides to look at and View; Present stays in the header", () => {
    expect(block).toContain('label="Edit this presentation on a computer"');
    expect(block).toContain("slideImageUrl(");
    expect(block).toContain(':to="viewHref"');
    expect(block).not.toMatch(/<AppSortable|<AppDropTarget|removeSlide|editAlt/);
    const t = template(files.deck);
    expect(t.indexOf('data-testid="deck-present"')).toBeLessThan(t.indexOf("<AppDeskOnly"));
  });
  it("desk: the details form and the slide grid after the phone branch", () => {
    const t = template(files.deck);
    const end = t.indexOf("</AppDeskOnly>");
    for (const s of ['@submit.prevent="saveDetails"', "<AppSortable"]) expect(t.indexOf(s)).toBeGreaterThan(end);
  });
});

describe("Space map editor", () => {
  it("phone: the map is viewed (not editable) with the desk line", () => {
    const src = files.map;
    expect(script(src)).toContain('canRun.value && !phone.value && view.value === "map"');
    expect(deskOnlyBlock(src)).toContain('label="Place spaces on this map on a computer"');
    expect(template(src)).toContain('<AppButton v-if="!phone || dirty"');
  });
});

describe("Decision editor", () => {
  const block = deskOnlyBlock(files.decision);
  it("phone: the question and options read-only, Extend through save()", () => {
    expect(block).toContain("Edit this decision on a computer");
    expect(block).toContain("o.label");
    expect(block).toMatch(/<form v-if="isOpen"[^>]*@submit.prevent="save"/);
    expect(block).not.toMatch(/<TiptapEditor|<AppSortable|choose\(/);
  });
  it("Open for votes and View stay in the header; the form after the phone branch", () => {
    const t = template(files.decision);
    expect(t.indexOf('data-testid="decision-open"')).toBeLessThan(t.indexOf("<AppDeskOnly"));
    expect(t.indexOf('id="decision-form"')).toBeGreaterThan(t.indexOf("</AppDeskOnly>"));
  });
});
