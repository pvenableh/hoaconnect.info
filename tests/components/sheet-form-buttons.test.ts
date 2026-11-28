/**
 * Every button in a sheet that holds a <form> declares its `type` (plan
 * session 6, E§6d).
 *
 * WHY THIS TEST EXISTS: the shadcn Button (and so AppButton) has no default
 * `type`, so inside a <form> it is a submit button. A sheet's form exists so
 * Enter and ⌘↩ submit it; a typeless "Move up" or "Add" inside the same form
 * would save the record instead. The footer counts too: its primary joins the
 * form with `form="…"`, and its Cancel must not.
 *
 * Reads templates only; child components' own buttons are not followed.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) return p.endsWith(join("components", "ui")) ? [] : walk(p);
    return p.endsWith(".vue") ? [p] : [];
  });

const BUTTON_TAG = /<(AppButton|Button|button)\b[^>]*>/gs;

function typelessButtons(src: string): string[] {
  const found: string[] = [];
  for (const sheet of src.matchAll(/<AppBottomSheet\b[\s\S]*?<\/AppBottomSheet>/g)) {
    if (!sheet[0].includes("<form")) continue;
    for (const tag of sheet[0].matchAll(BUTTON_TAG)) {
      if (!/\stype=|\s:type=/.test(tag[0])) found.push(tag[0].replace(/\s+/g, " ").slice(0, 90));
    }
  }
  return found;
}

describe("sheet forms", () => {
  const files = [...walk("app"), ...walk(join("core", "app"))];

  it("finds sheets with forms to check", () => {
    const withForms = files.filter((f) => /<AppBottomSheet\b[\s\S]*?<form[\s\S]*?<\/AppBottomSheet>/.test(readFileSync(f, "utf8")));
    expect(withForms.length).toBeGreaterThan(5);
  });

  it("no typeless button in a sheet's form", () => {
    const bad = files.flatMap((f) => typelessButtons(readFileSync(f, "utf8")).map((t) => `${f}: ${t}`));
    expect(bad).toEqual([]);
  });
});
