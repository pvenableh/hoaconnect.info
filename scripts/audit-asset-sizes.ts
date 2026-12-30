#!/usr/bin/env npx tsx
/**
 * Asset-sizes audit — an image URL that spells out a size, crop, format or
 * quality (`?width=…&format=webp`) instead of naming a Directus image preset
 * (`?key=thumb-sm`, core/shared/asset-url.ts). Directus stores a copy of every
 * size it is asked for, and is to serve presets only
 * (docs/plan-directus-image-presets.md). A GATE AT 0.
 *
 * Usage:
 *   pnpm audit:asset-sizes           # report (always exits 0)
 *   pnpm audit:asset-sizes --list    # every finding
 *   pnpm audit:asset-sizes --check   # the gate — exits 1 above the baseline
 */
import { runFileAudit } from "./lib/audit-kit";
import { findCustomAssetSizes } from "./lib/audit-matchers";

/**
 * ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts.
 *
 * 2026-12-30 — about 45 spelled-out sizes in 32 files moved to 25 presets; 0 after.
 */
const BASELINE = 0;

runFileAudit({
  name: "asset-sizes",
  script: "audit-asset-sizes.ts",
  baseline: BASELINE,
  globs: ["app/**/*.vue", "app/**/*.ts", "core/**/*.vue", "core/**/*.ts", "server/**/*.ts", "shared/**/*.ts"],
  scan: (src, file) => findCustomAssetSizes(src, file.endsWith(".vue") ? "vue" : "ts"),
  // The preset list itself, and the generated Directus types (the preset shape).
  exclude: (file) => file === "core/shared/asset-url.ts" || file === "core/types/directus.ts",
  fix: [
    "Name a preset: `?key=<preset>`, `withPreset(url, preset)`, `getUrl(id, preset)` or `widthPreset(px)` (core/shared/asset-url.ts).",
    "No preset fits: add one on Directus (Settings → Files & Storage → Storage Asset Presets), then to ASSET_PRESETS.",
    "Not a Directus asset URL: tag it `allow-asset-size: <why>`.",
  ],
});
