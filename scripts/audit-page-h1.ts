#!/usr/bin/env npx tsx
/**
 * Page-h1 audit — a raw `<h1>` in a page (plan §2.3, docs/spec-resource-scaffold.md).
 *
 * A page's title is `AppPageHeader`: in the workspace it registers with the
 * shell header, so every title has one size and one place. A RATCHET. Pages are
 * the route files and the page bodies they mount (`app/components/pages/`).
 *
 * Usage:
 *   pnpm audit:page-h1           # report (always exits 0)
 *   pnpm audit:page-h1 --list    # every finding
 *   pnpm audit:page-h1 --check   # the gate — exits 1 above the baseline
 */
import { runFileAudit } from "./lib/audit-kit";
import { findPageH1s } from "./lib/audit-matchers";

/**
 * ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts.
 *
 * 2026-11-14 (role-first Session 3) — measured **42** after Charges moved to
 * `AppPageHeader` (−1 from the census).
 *
 * 2026-11-16 — **41**: the count had already dropped by one.
 * 2026-11-28 (Apple platform session 6) — measured **40**.
 * 2026-12-11 (UX rollout W1.7) — **27**: a document's page is on `AppPageHeader`.
 * 2026-12-11 (UX rollout W2.4) — **24**: the three support pages are on `AppPageHeader`.
 * 2026-12-11 (UX rollout W6.3) — **21**: Moderation is on `AppPageHeader` (−1).
 * 2026-12-12 (UX rollout W9.5) — Communications › Audience is on `AppPageHeader` (−1).
 * 2026-12-12 (UX rollout W12.3) — **14**: Communications › Channels is on `AppPageHeader` (−1).
 * 2026-12-12 (UX rollout W12.3) — **8**: Request to Join is on `AppPageHeader`; its four outcomes are empty states (−6).
 * 2026-12-12 (UX rollout W12.3) — **6**: agency billing and My Organizations are on `AppPageHeader` (−2).
 * 2026-12-12 (UX rollout W12.3) — **0**: the six left are pages with no shell (approve links, sign-up, the presenter, a missing community), tagged `allow-page-h1` with why (−6). The ratchet is closed.
 */
const BASELINE = 0;

runFileAudit({
  name: "page-h1",
  script: "audit-page-h1.ts",
  baseline: BASELINE,
  globs: ["app/pages/**/*.vue", "app/components/pages/**/*.vue"],
  scan: (src) => findPageH1s(src),
  fix: [
    "Use `<AppPageHeader title=…>` (actions in `#actions`, a badge in `#meta`) — plan §2.3.",
    "Tag a deliberate inline title `allow-page-h1: <why>` (a public page with no shell).",
  ],
});
