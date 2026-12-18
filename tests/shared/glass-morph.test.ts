/**
 * Liquid Glass v2, P7: poppers grow out of their trigger, dialogs rise 40px from
 * 0.9, and all of it is off under reduced motion, transform and opacity only.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { morphStartPose } from "../../core/app/composables/useGlassMorph";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const css = read("core/app/assets/css/earnest-ui.css");

describe("morphStartPose", () => {
  it("lays the popper's top-left on the trigger's and scales it to the trigger", () => {
    const pose = morphStartPose(
      { left: 200, top: 20, width: 40, height: 32 },
      { left: 120, top: 56, width: 240, height: 320 },
    );
    expect(pose).toEqual({
      "--lg-morph-x": "80px",
      "--lg-morph-y": "-36px",
      "--lg-morph-sx": "0.1667",
      "--lg-morph-sy": "0.1000",
    });
  });

  it("never scales up, and floors a tiny scale", () => {
    const pose = morphStartPose(
      { left: 0, top: 0, width: 300, height: 1 },
      { left: 0, top: 0, width: 100, height: 400 },
    )!;
    expect(pose["--lg-morph-sx"]).toBe("1.0000");
    expect(pose["--lg-morph-sy"]).toBe("0.0500");
  });

  it("gives up on an unmeasured box", () => {
    expect(morphStartPose({ left: 0, top: 0, width: 0, height: 0 }, { left: 0, top: 0, width: 10, height: 10 })).toBeNull();
  });
});

describe("P7 motion CSS", () => {
  const block = (name: string) => css.match(new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";

  it("animates transform and opacity only", () => {
    for (const k of ["lg-morph-in", "lg-morph-out", "lg-dialog-rise", "lg-dialog-fall"]) {
      const body = block(k);
      expect(body, k).toMatch(/transform/);
      const props = [...body.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
      expect(props.every((p) => p === "transform" || p === "opacity"), `${k}: ${props}`).toBe(true);
    }
  });

  it("a dialog rises 40px from 0.9", () => {
    expect(block("lg-dialog-rise")).toMatch(/translate3d\(0, 40px, 0\) scale\(0\.9\)/);
    expect(read("app/components/App/BottomSheet.vue")).toMatch(/@keyframes dialog-pop \{\s*from \{ opacity: 0; transform: translate3d\(0, 40px, 0\) scale\(0\.9\)/);
  });

  it("only runs when motion is not reduced", () => {
    for (const sel of [/\.lg--thick\[data-side\]:is\(\[data-state='open'\]/, /\[data-slot="dialog-content"\]\[data-state="open"\]/, /\[data-lg-morph-source\] \{/]) {
      const at = css.search(sel);
      expect(at, String(sel)).toBeGreaterThan(-1);
      // Inside a no-preference block: no top-level `}` between its opener and the rule.
      const opener = css.lastIndexOf("@media (prefers-reduced-motion: no-preference)", at);
      expect(opener, String(sel)).toBeGreaterThan(-1);
      expect(css.slice(opener, at), String(sel)).not.toMatch(/\n\}/);
    }
  });
});
