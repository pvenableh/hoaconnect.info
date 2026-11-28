import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  COMPACT_QUERY,
  WIDE_QUERY,
  pointerFor,
  widthClassFor,
} from "#core/shared/layout/width-class";

describe("width classes", () => {
  it("compact < 640 · regular 640–1023 · wide ≥ 1024", () => {
    expect(COMPACT_QUERY).toBe("(max-width: 639px)");
    expect(WIDE_QUERY).toBe("(min-width: 1024px)");
    expect(widthClassFor(true, false)).toBe("compact");
    expect(widthClassFor(false, false)).toBe("regular");
    expect(widthClassFor(false, true)).toBe("wide");
  });

  it("pointer reads fine, then coarse, else none", () => {
    expect(pointerFor(true, false)).toBe("fine");
    expect(pointerFor(false, true)).toBe("coarse");
    expect(pointerFor(false, false)).toBe("none");
  });
});

// Width is decided in one place (plan session 4). A component that opens its
// own width `matchMedia` brings back the 639 / 767 / 768 drift.
describe("one width decision", () => {
  const roots = ["app", "core/app"];
  const allowed = new Set(["core/app/composables/useWidthClass.ts"]);
  // The public landing site's dock keeps its own line for now (§7 session 4).
  const baseline = new Set(["app/components/Org/Landing/LandingDock.vue"]);

  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (name === "node_modules" || p.endsWith("components/ui")) continue;
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(vue|ts)$/.test(name)) out.push(p);
    }
    return out;
  }

  it("no component outside useWidthClass queries width with matchMedia", () => {
    const offenders = roots
      .flatMap((r) => walk(r))
      .filter((f) => !allowed.has(f) && !baseline.has(f))
      .filter((f) => /matchMedia\([^)]*(min|max)-width/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
