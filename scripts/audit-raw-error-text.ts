#!/usr/bin/env npx tsx
/**
 * Raw-error-text audit — a screen that reads `.message` or `.statusMessage` off
 * a caught error itself instead of `failureReason(e, "plain fallback")`
 * (core/shared/failure-reason.ts). ofetch's own message is
 * `[POST] "/api/…": 422`, and it reached people in toasts. A RATCHET.
 *
 * Usage:
 *   pnpm audit:raw-error-text           # report (always exits 0)
 *   pnpm audit:raw-error-text --list    # every finding
 *   pnpm audit:raw-error-text --check   # the gate — exits 1 above the baseline
 */
import { runFileAudit, isVendoredUi } from "./lib/audit-kit";
import { findRawErrorText } from "./lib/audit-matchers";

/**
 * ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts.
 *
 * 2026-12-15 — about 400 reads in 200 files when the helper became the one way; 0 after.
 */
const BASELINE = 0;

runFileAudit({
  name: "raw-error-text",
  script: "audit-raw-error-text.ts",
  baseline: BASELINE,
  globs: ["app/**/*.vue", "app/**/*.ts", "core/app/**/*.vue", "core/app/**/*.ts"],
  scan: (src, file) => findRawErrorText(src, file.endsWith(".vue") ? "vue" : "ts"),
  // error.vue is Nuxt's own error page: it is handed the status line to show.
  exclude: (file) => isVendoredUi(file) || file === "app/error.vue",
  fix: [
    "Show `failureReason(e, \"What didn't happen. Try again.\")` from #core/shared/failure-reason.",
    "Not a caught error, or not shown to a person: tag it `allow-raw-error: <why>`.",
  ],
});
