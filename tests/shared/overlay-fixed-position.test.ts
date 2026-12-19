/**
 * The app's overlay wrappers put their glass classes over the stock shadcn
 * content, which centres itself with `fixed`. cn() is tailwind-merge: a
 * `relative` (or any position) in the wrapper's classes replaces `fixed`, and
 * the dialog drops to the foot of the page (Go Live's confirm, 2026-12-19).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { twMerge } from "tailwind-merge";

const WRAPPERS = ["ConfirmDialog", "SaveConflictDialog", "DialogContent", "SheetContent"];
const POSITION = /(?:^|[\s'"`])(?:static|relative|absolute|sticky)(?=[\s'"`])/;

describe("overlay wrappers keep the stock fixed position", () => {
  for (const name of WRAPPERS) {
    it(`${name} adds no position class over the stock content`, () => {
      const src = readFileSync(`app/components/App/${name}.vue`, "utf8");
      const glass = [...src.matchAll(/["'`]([^"'`]*\blg lg--thick\b[^"'`]*)["'`]/g)].map((m) => m[1]!);
      expect(glass.length).toBeGreaterThan(0);
      for (const cls of glass) {
        expect(cls).not.toMatch(POSITION);
        expect(twMerge("fixed top-[50%] left-[50%]", cls)).toContain("fixed");
      }
    });
  }
});
