import { describe, expect, it } from "vitest";
import { sanitizeSvgLogo as clean } from "#core/shared/svg-logo";

const PATH = '<path d="M0 0h10v10z"/>';
const svg = (inner: string, attrs = 'viewBox="0 0 10 10"') => `<svg ${attrs}>${inner}</svg>`;

describe("sanitizeSvgLogo", () => {
  it("keeps a logo's shapes, sizes and paint", () => {
    const logo = svg('<g transform="translate(1 2)"><path d="M0 0h10v10z" fill="#1c1a16"/><circle cx="5" cy="5" r="2" stroke="red"/></g>', 'xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10"');
    expect(clean(`<?xml version="1.0"?><!DOCTYPE svg><!-- made by hand -->${logo}`)).toBe(logo.replace('xmlns="http://www.w3.org/2000/svg" ', ""));
  });

  it("turns class rules and style into attributes, style winning, so no stylesheet reaches the page", () => {
    const out = clean(svg('<defs><style>.a,.b{fill:#fff}.b{stroke:red;position:fixed}</style></defs><path class="b" fill="#000" d="M0 0"/><path class="a" style="fill: blue; inset: 0" d="M1 1"/>'));
    expect(out).toBe(svg('<defs></defs><path fill="#fff" d="M0 0" stroke="red"/><path d="M1 1" fill="blue"/>'));
  });

  it("keeps gradients and clips, their ids out of the page's way", () => {
    const out = clean(svg('<linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient><linearGradient id="h" xlink:href="#g"/><rect id="app" width="5" height="5" fill="url(#h)"/>'));
    expect(out).toContain('<linearGradient id="logo-h" href="#logo-g"/>');
    expect(out).toContain('<rect id="logo-app" width="5" height="5" fill="url(#logo-h)"/>');
  });

  it.each([
    ["a script", `<script>x()</script>${PATH}`],
    ["a script hidden in CDATA", `<script><![CDATA[ x("</script>") ]]></script>${PATH}`],
    ["handlers, however quoted", `<path onload='x()' onclick=x() ONERROR="x()" d="M0 0"/>`],
    ["a handler split off by a slash", `<path/onload="x()" d="M0 0"/>`],
    ["an outside file in paint", '<path fill="url(https://evil.example/x.svg#a)" style="mask: url(//evil.example)" d="M0 0"/>'],
    ["HTML in a title", `<title><img src=x onerror=x()></title>${PATH}`],
    ["an editor's data", `<sodipodi:namedview><img src=x onerror=x()></sodipodi:namedview>${PATH}`],
  ])("drops %s and keeps the drawing", (_what, inner) => {
    const out = clean(svg(inner));
    expect(out).toContain("<path");
    const host = document.createElement("div");
    host.innerHTML = out;
    for (const el of host.querySelectorAll("*")) {
      expect(["svg", "path"]).toContain(el.tagName.toLowerCase());
      for (const a of el.getAttributeNames()) expect(["viewBox", "viewbox", "d"]).toContain(a);
    }
    expect(out).not.toContain("evil");
  });

  it.each([
    ["HTML inside the drawing", `<foreignObject><img src=x onerror=x()></foreignObject>${PATH}`],
    ["a link", `<a href="javascript:x()">${PATH}</a>`],
    ["an animation that could set a link", `<animate attributeName="href" values="javascript:x()"/>${PATH}`],
    ["an embedded picture", '<image href="data:image/png;base64,AA"/>'],
    ["a stylesheet with more than class rules", `<style>body{display:none}</style>${PATH}`],
    ["an import", `<style>@import "https://evil.example/x.css";</style>${PATH}`],
  ])("gives up on %s, so the file is shown as an image", (_what, inner) => {
    expect(clean(svg(inner))).toBe("");
  });

  it("gives up on anything that is not one SVG drawing", () => {
    for (const bad of [null, undefined, {}, "", "<p>Hi</p>", `<div>${svg(PATH)}</div>`, svg(""), svg(PATH.repeat(6000))]) expect(clean(bad)).toBe("");
    expect(clean(`${svg(PATH)}<img src=x onerror=x()>`)).toBe(svg(PATH));
  });

  it("writes text as text, and closes what was left open", () => {
    expect(clean('<svg><text x="1">A &amp; B > <tspan>C')).toBe('<svg><text x="1">A &amp; B &gt; <tspan></tspan></text></svg>');
  });

  it("stays quick on a hostile file", () => {
    const started = performance.now();
    for (const s of ['<a "', "<path ", "<style>", "{", "<!--", '<a b="']) clean(`<svg>${s.repeat(99_000 / s.length)}`);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
