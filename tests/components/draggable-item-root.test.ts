/**
 * A vuedraggable `#item` slot renders one element, never a bare <slot> or an
 * HTML comment first.
 *
 * WHY THIS TEST EXISTS: vuedraggable marks each item's root `data-draggable`,
 * and Sortable drags only marked children. A bare <slot> is a fragment and can't
 * carry the mark, so nothing in the list could be dragged; the page editor's
 * sections (LandingBuilderCanvas's `card` slot) shipped that way. A comment
 * before the root is worse: "Item slot must have only one child" in dev.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(__dirname, "../..");

function vueFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "ui" ? [] : vueFiles(p);
    return p.endsWith(".vue") ? [p] : [];
  });
}

describe("vuedraggable item roots", () => {
  it("no #item slot starts with a bare <slot> or a comment", () => {
    const bad: string[] = [];
    for (const file of vueFiles(join(ROOT, "app/components"))) {
      const src = readFileSync(file, "utf8");
      if (!src.includes("<draggable")) continue;
      for (const m of src.matchAll(/<template\s+#item\b[^>]*>\s*(<slot\b|<!--)/g)) bad.push(`${relative(ROOT, file)}: ${m[1]}`);
    }
    expect(bad).toEqual([]);
  });
});
