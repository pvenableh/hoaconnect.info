/**
 * `.stagger-item` enters with an animation whose `backwards` fill hides it until it
 * runs; with reduced motion the animation is off and earnest-ui.css shows the
 * item. A second rule elsewhere that sets its opacity (main.css once did, and
 * loaded later) wins over that and leaves every staggered row invisible for
 * someone who asked for less motion.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = (f: string) => readFileSync(join(process.cwd(), "core/app/assets/css", f), "utf8");

describe(".stagger-item under reduced motion", () => {
  it("earnest-ui.css shows it when motion is reduced", () => {
    expect(css("earnest-ui.css")).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.stagger-item\s*\{[^}]*opacity:\s*1/);
  });

  it("no other stylesheet sets its opacity or transform", () => {
    const rule = /(^|[\s,}])\.stagger-item\s*\{([^}]*)\}/g;
    for (const f of ["main.css"]) {
      for (const m of css(f).matchAll(rule)) expect(m[2], f).not.toMatch(/opacity|transform/);
    }
  });
});
