/**
 * At every width the bar's centre is one cell: the community's name, then the
 * page title once the large title has scrolled under the bar (it was phone-only
 * until the hub crumb left the bar, 2026-12-19). They used to
 * cross-fade over the same 240ms, so for a moment both were half-drawn on top
 * of each other (7.3's walk, fixed in 8.3). Now they hand over in turn: the
 * line leaving goes in --motion-fast, and the line arriving waits that long.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const nav = readFileSync("app/components/App/Nav.vue", "utf8");
const phone = (() => {
  const at = nav.indexOf("/* @handover ");
  const end = nav.indexOf("/* @handover-end */");
  expect(at).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(at);
  return nav.slice(at, end);
})();
/** The `transition` of the rule whose selector is exactly `selector`. */
const transitionOf = (selector: string): string => {
  const at = phone.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  const body = phone.slice(at, phone.indexOf("}", at));
  return body.match(/transition:([^;]*);/)?.[1]?.replace(/\s+/g, " ").trim() ?? "";
};
/** One property's part of a transition list (commas inside var() kept). */
const part = (t: string, prop: string) => {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of t) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  parts.push(cur.trim());
  return parts.find((s) => s.startsWith(`${prop} `)) ?? "";
};

describe("the bar's name and page title hand over, never overlap", () => {
  const arriving = [".app-nav__brand", ".app-nav__centre--title .app-nav__page"];
  const leaving = [".app-nav__page", ".app-nav__centre--title .app-nav__brand"];

  it("the line leaving fades in --motion-fast and starts at once", () => {
    for (const sel of leaving) {
      const op = part(transitionOf(sel), "opacity");
      expect(op, sel).toBe("opacity var(--motion-fast, 160ms) ease");
    }
  });

  it("the line arriving waits until the other has gone", () => {
    for (const sel of arriving) {
      const op = part(transitionOf(sel), "opacity");
      expect(op, sel).toMatch(/^opacity var\(--motion-base, 240ms\) ease var\(--motion-fast, 160ms\)$/);
      expect(part(transitionOf(sel), "visibility"), sel).toBe("visibility 0s linear var(--motion-fast, 160ms)");
    }
  });

  it("names the page once: no hub crumb, and the line waits for the scroll", () => {
    expect(nav).not.toContain("hubCrumb");
    // Outside any width query, so it holds on desktop too.
    expect(phone).toMatch(/\.app-nav__page \{[^}]*visibility: hidden;/);
  });
});
