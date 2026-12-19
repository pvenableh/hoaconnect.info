/**
 * The budget page's "Review theirs" (docs/spec-presence.md §3): it rereads
 * before it leaves edit mode, so the table never shows the figures the page
 * loaded with while the reread is in flight.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const source = readFileSync("app/components/pages/BudgetPage.vue", "utf8");

describe("the budget page's Review theirs", () => {
  it("rereads before it leaves edit mode", () => {
    const reload = source.match(/reload:\s*async\s*\(\)\s*=>\s*\{([\s\S]*?)\n\s*\},/)?.[1] ?? "";
    const reread = reload.indexOf("await refresh()");
    const leave = reload.indexOf("editing.value = false");
    expect(reread).toBeGreaterThanOrEqual(0);
    expect(leave).toBeGreaterThan(reread);
  });
});
