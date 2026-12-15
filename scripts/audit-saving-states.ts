#!/usr/bin/env npx tsx
/**
 * Saving-states audit — a screen that keeps its own "saving" flag or writes its
 * own "Saving…" instead of `useSaving()` (docs/spec-saving-state.md). A RATCHET.
 *
 * The two shared buttons are exempt: they are where the word lives.
 *
 * Usage:
 *   pnpm audit:saving-states           # report (always exits 0)
 *   pnpm audit:saving-states --list    # every finding
 *   pnpm audit:saving-states --check   # the gate — exits 1 above the baseline
 */
import { runFileAudit, isVendoredUi } from "./lib/audit-kit";
import { findSavingStates } from "./lib/audit-matchers";

/**
 * ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts.
 *
 * 2026-12-15 — 248 findings in 193 files when the shared state was built; 0
 * after every screen moved. What still keeps its own flag is tagged with why.
 */
const BASELINE = 0;

const SHARED = new Set(["app/components/App/Button.vue", "app/components/ActionButton.vue"]);

runFileAudit({
  name: "saving-states",
  script: "audit-saving-states.ts",
  baseline: BASELINE,
  globs: ["app/**/*.vue", "core/app/**/*.vue"],
  scan: findSavingStates,
  exclude: (file) => isVendoredUi(file) || SHARED.has(file),
  fix: [
    "Run the write through `useSaving()` and give the pressed button `:saving=\"saving.is()\"` — docs/spec-saving-state.md.",
    "Work that is not a save (a draft, reading a file): tag it `allow-saving-state: <why>`.",
  ],
});
