#!/usr/bin/env npx tsx
/**
 * Button-shape audit — a button (or a single-line field) with a rectangle's corner.
 *
 * docs/plan-glass-shapes.md §3: a labelled button is a capsule and an icon-only
 * button a circle. `appButtonClasses` and `ActionButton` already draw them that
 * way, so a finding is a call site overriding the shape (`rounded-md`, a literal
 * `border-radius`) or a raw `<button>` drawing its own. A RATCHET. The vendored
 * `ui/` is skipped; `Matcher: findButtonShapes` in lib/audit-matchers.ts.
 *
 * Usage:
 *   pnpm audit:button-shape           # report (always exits 0)
 *   pnpm audit:button-shape --list    # every finding
 *   pnpm audit:button-shape --top     # worst files
 *   pnpm audit:button-shape --check   # the gate — exits 1 above the baseline
 */
import { runFileAudit, isVendoredUi, isPublicTheme } from "./lib/audit-kit";
import { findButtonShapes } from "./lib/audit-matchers";

/**
 * ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts.
 *
 * 2026-12-12 (glass shapes P1) — measured **267**, after the button
 * family became capsules. P5 sweeps them by folder; P7 takes the money folders.
 * 2026-12-12 (glass shapes P5a) — **223**: Homes and Work swept.
 * 2026-12-12 (glass shapes P5b) — **131**: Community and shell swept.
 * 2026-12-12 (glass shapes P5c) — **51**: Setup, account, operator and page bodies
 * swept; what is left is money (P7) and LandingBuilder (P6).
 * 2026-12-12 (glass shapes P6) — **37**: the public-theme folders (LandingBuilder,
 * Marketing, PageBlocks) are out of scope by path (plan §7); every finding left
 * is in the money folders, for P7.
 */
const BASELINE = 37;

runFileAudit({
  name: "button-shape",
  script: "audit-button-shape.ts",
  baseline: BASELINE,
  globs: ["app/**/*.vue", "app/**/*.ts", "core/app/**/*.vue", "core/app/**/*.ts"],
  scan: (src, file) => findButtonShapes(src, file.endsWith(".ts") ? "ts" : "vue"),
  // Public sites keep their own theme: plan-glass-shapes §7 (P6).
  exclude: (f) => isVendoredUi(f) || isPublicTheme(f),
  fix: [
    "Drop the override: `<AppButton>` is already a capsule, `size=\"icon*\"` a circle (docs/plan-glass-shapes.md §3).",
    "A raw button takes `rounded-full`. Tag a deliberate rectangle `allow-shape: <why>` (a full-width row, a calendar cell).",
    "`<AppSelectTrigger>`, `<DateInput>` and `<DateTimeInput>` are capsules too: drop the `rounded-*` (filters and form fields alike).",
  ],
});
