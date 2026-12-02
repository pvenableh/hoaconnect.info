#!/usr/bin/env npx tsx
/**
 * Hover-reveal audit — a `:hover` rule that shows hidden content, outside
 * `@media (hover: hover)`; and `any-hover` / `any-pointer` in CSS.
 *
 * iOS Safari spends the first tap on showing what a hover revealed, so a link
 * takes two taps. A phone and an iPad with a trackpad both report
 * `any-hover: hover`, so that query never guards it. The dock's tooltip had
 * exactly this bug (334841b5); the pattern is
 * `@media (hover: hover) and (pointer: fine) { .x:hover .tip { opacity: 1 } }`.
 * Tailwind's `hover:` variant already emits that query, so only hand-written
 * CSS (`<style>` blocks and .css files; the vendored `ui/` kit is exempt) counts.
 * A deliberate exception is tagged `allow-hover-reveal: <why>`.
 *
 * Usage:
 *   pnpm audit:hover-reveal           # report (always exits 0)
 *   pnpm audit:hover-reveal --list    # every finding
 *   pnpm audit:hover-reveal --check   # the gate — exits 1 above the baseline
 */
import { finish, isVendoredUi, readRepoFile, trackedFiles, type Finding } from "./lib/audit-kit";
import { findHoverReveals, styleBlocks } from "./lib/audit-matchers";

/** ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts. A gate at zero. */
const BASELINE = 0;

const findings: Finding[] = [];
let allowed = 0;
const css = trackedFiles(["app/**/*.css", "core/**/*.css"]).filter((f) => !isVendoredUi(f));
for (const file of css) {
  const src = readRepoFile(file);
  const r = findHoverReveals(src);
  allowed += r.allowed;
  for (const h of r.hits) findings.push({ file, line: h.line, text: h.text });
}
const vue = trackedFiles(["app/**/*.vue", "core/**/*.vue"]).filter((f) => !isVendoredUi(f));
for (const file of vue) {
  const src = readRepoFile(file);
  if (!src.includes("<style")) continue;
  const raw = src.split("\n");
  for (const b of styleBlocks(src)) {
    const r = findHoverReveals(b.body, b.startLine, raw);
    allowed += r.allowed;
    for (const h of r.hits) findings.push({ file, line: h.line, text: h.text });
  }
}

finish({
  name: "hover-reveal",
  script: "audit-hover-reveal.ts",
  baseline: BASELINE,
  findings,
  note: `${css.length} stylesheets + ${vue.length} SFCs scanned${allowed ? ` · ${allowed} tagged allow-hover-reveal` : ""}`,
  fix: [
    "Wrap the :hover rule: `@media (hover: hover) and (pointer: fine) { … }` (see App/Dock.vue).",
    "Never gate on any-hover / any-pointer: a phone with a trackpad reports it. Show the content another way on touch.",
    "A deliberate exception → `/* allow-hover-reveal: <why> */` on or above the rule.",
  ],
});
