#!/usr/bin/env npx tsx
/**
 * Glass-content audit — glass is a layer for chrome, never for content.
 *
 * `audit:materials` gates WHERE a blur is written (only earnest-ui.css); this one
 * gates WHAT WEARS it (docs/plan-apple-platform-direction.md, session 10; Earnest's
 * `audit:glass-content`, E§6i). A card, a rail or a panel that sits in the page is
 * content and wears the flat material, `ios-card`. Glass belongs to what floats
 * over content: bars, the dock, menus, popovers, sheets, dialogs, scrims, toasts.
 *
 * A finding is a glass class in a quoted string (a `class` attribute, a `:class`
 * binding, a `cn()` call) of an app .vue / .ts file:
 *   glass, glass-surface, glass-surface--strong, glass-ultra, glass-bar,
 *   glass-body, material-bar / -menu / -sheet, mat-blur-*
 * Not counted:
 *   - app/components/ui/ (vendored shadcn, stays stock);
 *   - app/components/App/ (the chrome primitives: Nav, Dock, sheets, dialogs,
 *     menus, the slide-over, the sub-nav — the wrappers every other file uses);
 *   - the landing scope, which owns its own glass (landing.css, audit:materials);
 *   - a line tagged `allow-glass-chrome: <why>` on it or within five lines above (the
 *     opening tag of a multi-line element),
 *     for chrome that lives outside App/ (the auth cards over the backdrop, a
 *     floating bulk-action bar, a popover built by hand).
 * Comments are blanked first, so prose ABOUT glass never counts.
 *
 * Usage:
 *   pnpm audit:glass-content           # report
 *   pnpm audit:glass-content --list
 *   pnpm audit:glass-content --check
 */
import { blankComments, finish, hasMarker, isVendoredUi, readRepoFile, trackedFiles, type Finding } from "./lib/audit-kit";

/** Gate at 0: no baseline. Measured 2 on 2026-11-28 (the Responsibilities map's rail and slider), fixed the same day. */
const BASELINE = 0;

const CHROME_DIR = "app/components/App/";
const LANDING_SCOPE = [
  /^app\/components\/Org\/Landing\//,
  /^app\/components\/Marketing\/Landing\.vue$/,
  /^app\/pages\/(experimental|property-managers|your-data)\.vue$/,
];
const MARKER = "allow-glass-chrome";

const GLASS_CLASS = /^(glass|glass-surface|glass-surface--strong|glass-ultra|glass-bar|glass-body|material-(bar|menu|sheet)|mat-blur-[a-z]+)$/;
const QUOTED = /(["'`])((?:(?!\1).)*)\1/g;

const findings: Finding[] = [];
const files = trackedFiles(["app/**/*.vue", "app/**/*.ts"]).filter(
  (f) => !isVendoredUi(f) && !f.startsWith(CHROME_DIR) && !LANDING_SCOPE.some((re) => re.test(f)),
);
for (const file of files) {
  const raw = readRepoFile(file);
  const rawLines = raw.split("\n");
  const lines = blankComments(raw, file.endsWith(".vue") ? "vue" : "ts").split("\n");
  lines.forEach((text, i) => {
    for (const m of text.matchAll(QUOTED)) {
      // `:class` / `cn()` strings may carry Tailwind variants (`sm:glass-bar`); the class is after the last colon.
      // A sentence in a string ("Clean white, cyan, liquid glass") is copy, not a class list.
      if (/[,.!?]\s|^[A-Z]/.test(m[2]!)) continue;
      const hit = m[2]!.split(/\s+/).map((t) => t.split(":").pop()!).find((t) => GLASS_CLASS.test(t));
      if (!hit) continue;
      if (hasMarker(rawLines, i, MARKER, 5)) break;
      findings.push({ file, line: i + 1, text: text.trim().slice(0, 140), key: hit });
      break;
    }
  });
}

finish({
  name: "glass-content",
  script: "audit-glass-content.ts",
  baseline: BASELINE,
  findings,
  note: `${files.length} files scanned · glass only on chrome (${CHROME_DIR}, ui/, landing, or tagged ${MARKER})`,
  fix: [
    "Content (a card, a rail, a panel in the page): use `ios-card`, the flat material, not glass.",
    `Chrome outside ${CHROME_DIR} (floats over content): tag it \`<!-- ${MARKER}: <why> -->\` on the line or up to five above.`,
  ],
});
