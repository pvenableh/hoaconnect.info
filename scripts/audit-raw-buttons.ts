#!/usr/bin/env npx tsx
/**
 * Raw-buttons audit — a bare `<button>` outside the shared button tiers.
 *
 * The tiers carry the focus ring, press state, haptic and disabled treatment. A RATCHET. The vendored `ui/`
 * is skipped, the shell primitives below are exempt by path, and ActionButton (the T3/T4 primitive)
 * carries an `allow-raw-button` marker.
 *
 * Usage:
 *   pnpm audit:raw-buttons           # report (always exits 0)
 *   pnpm audit:raw-buttons --list    # every finding
 *   pnpm audit:raw-buttons --check   # the gate — exits 1 above the baseline
 */
import { runFileAudit, isVendoredUi, isPublicTheme, isCustomSection, trackedFiles } from "./lib/audit-kit";
import { findRawButtons } from "./lib/audit-matchers";

/**
 * The shell primitives. These ARE the controls everything else is told to use
 * (the dock icons, the segmented control, the sheet grabber…), so a raw
 * `<button>` inside them is the implementation, not a bypass. Asserted to exist
 * so a rename can't silently turn the exemption into a no-op.
 */
const PRIMITIVES = [
  "app/components/App/Nav.vue",
  "app/components/App/AccountMenu.vue",
  "app/components/App/AccountMenuBody.vue",
  "app/components/App/SegmentedControl.vue",
  "app/components/App/BottomSheet.vue",
  "app/components/App/SlideOverShell.vue",
  "app/components/App/DataTable.vue",
];
{
  const tracked = new Set(trackedFiles(["app/components/App/*.vue"]));
  const missing = PRIMITIVES.filter((p) => !tracked.has(p));
  if (missing.length) {
    console.error(`✗ raw-buttons audit: exempted primitive(s) no longer exist: ${missing.join(", ")}`);
    process.exit(1);
  }
}

/**
 * ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts.
 *
 * 2026-11-05 (Phase 8) — measured **318**. 318 outside `ui/button` and the 7 shell primitives.
 *
 * 2026-11-05 (Phase 9) — **313**: the subscription page's buttons are `<Button>` / `AppSegmentedControl` (−5).
 *
 * 2026-11-16 — **307**. The comment-blanking fix uncovered 2 (account.vue's tab
 * row, the gallery editor's remove badge); both fixed, plus the avatar's remove
 * badge, on an already-lower count.
 *
 * 2026-11-18 (Phase 4, Session 12) — **301**: the six-knob appearance panel and
 * ThemeSelector.vue are gone (one Appearance and Tint panel on type tokens).

 * 2026-11-18 (Phase 4, the header and dock) — **300**: the hamburger sheet,
 * the bell, the App Library and the header's chat and assistant buttons are
 * gone; the avatar's menu and the phone's dock are on type and colour tokens.
 *
 * 2026-11-18 (Phase 4, Session 16) — **297**: the floating View bar is one
 * small button on the public preview.
 *
 * 2026-11-18 (Phase 4, Session 17) — **293**: the Board Room's hand-made
 * `t-btn` buttons are the kit's pill `<Button>`.
 *
 * 2026-12-11 (UX rollout W3.3) — **263**: the ledger's Details and Load older are `AppButton`s.
 * 2026-12-11 (UX rollout W6.3) — **258**: Moderation's filter buttons are `AppTabLine`.
 * 2026-12-12 (glass shapes P5a) — **234**: Homes and Work actions are `ActionButton`s;
 * rows, chips and chart marks that are not actions are tagged.
 * 2026-12-12 (glass shapes P5b) — **133**: Community and shell actions are
 * `AppButton` / `ActionButton`s; rows, chips, switches and text links are tagged.
 * 2026-12-12 (glass shapes P5c) — **36**: Setup, account, operator and page bodies
 * swept; what is left is money (P7), LandingBuilder and Marketing (P6).
 * 2026-12-12 (glass shapes P6) — **8**: the public-theme folders (LandingBuilder,
 * Marketing, PageBlocks) are out of scope by path (plan §7); every finding left
 * is in the money folders, for P7.
 */
const BASELINE = 8;

runFileAudit({
  name: "raw-buttons",
  script: "audit-raw-buttons.ts",
  baseline: BASELINE,
  globs: ["app/**/*.vue", "core/app/**/*.vue"],
  scan: (src) => findRawButtons(src),
  // Public sites keep their own theme: plan-glass-shapes §7 (P6).
  exclude: (f) => isVendoredUi(f) || isPublicTheme(f) || isCustomSection(f) || PRIMITIVES.includes(f),
  fix: [
    "Use `<AppButton>` (primary / outline / ghost) `<ActionButton>` (inline T3/T4) — docs/button-type-case-system.md.",
    "Tag a deliberate raw button `allow-raw-button: <why>` (a calendar cell, a drag handle).",
  ],
});
