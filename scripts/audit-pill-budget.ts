#!/usr/bin/env npx tsx
/**
 * Pill-budget audit — pill-shaped controls (calm shell, spec-calm-shell §5).
 * Buttons are exempt since docs/plan-glass-shapes.md: they are meant to be
 * capsules.
 *
 * The calm shell gives navigation, actions, views, filters and status each a
 * shape of its own; a pill is for none of them. This counts every pill site in
 * `app/**` and `core/app/**` (a tag with `rounded-full`, a Badge, a Tabs
 * trigger, a component pill by its own file) once per source line: the gate,
 * a RATCHET, independent of data. The page report (`--pages [filter]`) walks a
 * page through its layout and component tree as the browser draws it and never
 * gates; that number is the done-when of the P2 page packages.
 *
 * Usage:
 *   pnpm audit:pill-budget                # report
 *   pnpm audit:pill-budget --list [--top] # every site / worst files
 *   pnpm audit:pill-budget --check        # the gate
 *   pnpm audit:pill-budget --pages [admin/members,admin/requests]
 *
 * Tag a deliberate pill `allow-pill: <why>` in a comment within two lines.
 * Resolver and rules: scripts/lib/pill-budget.ts. Names of the calm primitives
 * that count 0: `CALM` there.
 *
 * Calibration (2026-12-06, browser 1440x900 as demo admin vs resolver at
 * LOOP_WEIGHT 1, `--calibrate` reprints it from scripts/fixtures/pill-budget-browser.json):
 *   /admin/members   browser 24  resolver 28  (+17%)  within 25%
 *   /admin/requests  browser 18  resolver 16  (-11%)  within 25%
 *   /admin/payments  browser 17  resolver 29  (+71%)  known gap
 *   /admin/meetings  browser 15  resolver 27  (+80%)  known gap
 *   /                browser 10  resolver 44          known gap (dashboard widgets from data)
 * LOOP_WEIGHT is 1: the browser shows a few rows, so a repeated element counts
 * once in the page report (4 over-counted every list). Dock weighs 0, because it
 * is not drawn at 1440px. The three gaps are branches a static read cannot
 * tell apart (v-if/v-else swaps, per-role sections, data-built widgets); the
 * numbers stay an upper bound and the ratchet is unaffected. The fixture is
 * documentation, not a gate.
 */
import { readFileSync } from "node:fs";
import { ROOT, finish, isVendoredUi, trackedFiles } from "./lib/audit-kit";
import { LOOP_WEIGHT, PAGE_BUDGET, createResolver } from "./lib/pill-budget";

/**
 * ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts. Lowered by each P2
 * package's commit.
 *
 * 2026-12-06 (P2b) — measured 413 pill sites (own-pill files included).
 * 2026-12-06 (P2c) — 377: Homes pages on the calm primitives (Members: split primary, ⋯,
 * tab line, status dots; vendors/spaces/security tab lines; unit forms 8px).
 * 2026-12-06 (P2d) — 306: Work pages (requests, projects, teams, inquiries, leads, moderation).
 * 2026-12-06 (P2e) — 235: Money pages (one primary, tab lines, 8px actions and chips; stat cards stay).
 * 2026-12-06 (P2f) — 158: Community pages (meetings, email, channels, ideas, polls, governing, responsibilities, boardroom).
 * 2026-12-06 (P2g) — 117: Today and Setup pages (dashboard, users, connections, domains, funds, home stacks).
 * 2026-12-06 (P2r) — 116: AI wallet meter in Draft with AI is 8px (a status pill on compose).
 * 2026-12-06 (P4d) — 113: the dock and the section strip are deleted.
 * 2026-12-06 (P4d) — 112: AppButton's default is 8px, not a pill.
 * 2026-12-11 (W5.2) — 108: ResourceIndex's phone Filters toggle is an 8px button
 * (its filters moved into AppFilterSheet; the chips are tagged allow-pill).
 * 2026-12-12 (UX rollout W12.5) — 106: the count the tree had reached by the end of the UX rollout (W12.5).
 * 2026-12-12 (docs/plan-glass-shapes.md P1) — RE-BASED to 74. Buttons are
 * capsules on purpose now, so AppButton, ActionButton and appButtonVariants()
 * sites stopped counting (their shape is `audit:button-shape`'s job). Navigation,
 * status, filter and raw-button pills still count.
 * 2026-12-12 (glass shapes P5c) — **71**.
 * 2026-12-19 — **67**: the floor strip's More is the capsule's last cell, and
 * single-line fields are capsules (filters included).
 */
const BASELINE = 67;

const argv = process.argv.slice(2);
const pagesAt = argv.indexOf("--pages");
const calibrate = argv.includes("--calibrate");

const resolver = createResolver();

if (calibrate) {
  const fixture = JSON.parse(readFileSync(`${ROOT}/scripts/fixtures/pill-budget-browser.json`, "utf8")) as {
    pages: Record<string, { route: string; browser: number }>;
  };
  console.log(`LOOP_WEIGHT ${LOOP_WEIGHT}; tolerance ±25% of the browser count`);
  for (const [file, m] of Object.entries(fixture.pages)) {
    const r = resolver.page(`app/pages${file}.vue`);
    const total = r.own + r.children + r.chrome;
    const off = (total - m.browser) / m.browser;
    const ok = Math.abs(off) <= 0.25;
    console.log(
      `${ok ? "✓" : "·"} ${m.route.padEnd(24)} browser ${String(m.browser).padStart(3)}  resolver ${String(total).padStart(3)}  ${(off * 100).toFixed(0).padStart(5)}%${
        ok ? "" : "  known gap: static template holds branches the first paint does not show (v-if/v-else swaps, per-role sections, widget lists built from data)"
      }`,
    );
  }
} else if (pagesAt >= 0) {
  const filterArg = argv[pagesAt + 1];
  const filters = filterArg && !filterArg.startsWith("--") ? filterArg.split(",") : [];
  const pages = trackedFiles(["app/pages/**/*.vue"]).filter(
    (f) => !filters.length || filters.some((x) => f.includes(x)),
  );
  const rows = pages.map((f) => ({ f, ...resolver.page(f) }));
  rows.sort((a, b) => b.own + b.children + b.chrome - (a.own + a.children + a.chrome));
  console.log(`page${" ".repeat(60)}own children chrome  total  controls  (LOOP_WEIGHT ${LOOP_WEIGHT}, budget ${PAGE_BUDGET})`);
  for (const r of rows) {
    const total = r.own + r.children + r.chrome;
    const route = r.f.replace(/^app\/pages/, "").replace(/\.vue$/, "");
    const over = r.controls > PAGE_BUDGET ? " over" : "";
    console.log(
      `${route.padEnd(64)}${String(r.own).padStart(4)}${String(r.children).padStart(9)}${String(r.chrome).padStart(7)}${String(total).padStart(7)}${String(r.controls).padStart(9)}${over}  ${r.layout ?? "-"}`,
    );
  }
} else {
  const files = trackedFiles(["app/**/*.vue", "core/app/**/*.vue"]).filter((f) => !isVendoredUi(f));
  const sites = resolver.gateSites(files);
  finish({
    name: "pill-budget",
    script: "audit-pill-budget.ts",
    baseline: BASELINE,
    findings: sites,
    note: `${files.length} files scanned · ${(sites as unknown as { allowed: number }).allowed} tagged allow-pill`,
    fix: [
      "Navigation is a text list or tab line (AppTabLine), status a dot and a word (AppStatusDot), views a tab line,",
      "the one primary action a filled button (AppSplitButton for two forms), the rest behind ⋯ (PageHeader `more`).",
      "Tag a deliberate pill `allow-pill: <why>` — docs/spec-calm-shell.md §3.",
    ],
  });
}
