#!/usr/bin/env npx tsx
/**
 * Page-eyebrow audit — the small line above a page's title names the hub the
 * page sits in (plan-operate-first-ux §3.3). `<AppPageHeader>` fills it from
 * the nav registry (`hubLabelForPath`) when no eyebrow is passed, so a static
 * `eyebrow="…"` is a hand-kept copy that drifts. A GATE at zero: drop the
 * attribute, bind it to something specific, or tag the line
 * `allow-page-eyebrow: <why>` (within three lines above the tag).
 *
 * Usage:
 *   pnpm audit:page-eyebrow           # report (always exits 0)
 *   pnpm audit:page-eyebrow --list    # every finding
 *   pnpm audit:page-eyebrow --check   # the gate — exits 1 on any finding
 */
import { runFileAudit } from "./lib/audit-kit";
import { findStaticEyebrows } from "./lib/audit-matchers";

runFileAudit({
  name: "page-eyebrow",
  script: "audit-page-eyebrow.ts",
  baseline: 0,
  globs: ["app/**/*.vue"],
  exclude: (f) => f.startsWith("app/components/ui/"),
  scan: (src) => findStaticEyebrows(src),
  fix: [
    "Drop `eyebrow=\"…\"` from <AppPageHeader>: it names the hub from core/shared/nav/registry.ts.",
    "Bind it (`:eyebrow`) only where the page names something specific, or tag `allow-page-eyebrow: <why>`.",
  ],
});
