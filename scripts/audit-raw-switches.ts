#!/usr/bin/env npx tsx
/**
 * Raw-switches audit — the shadcn `<Switch>` used directly (plan session 14).
 *
 * A toggle is `<AppSwitch>`: the same props and events, plus the label that
 * makes a tap tick on iPhone (AppHapticTick). The stock `<Switch>` never ticks
 * there, so a new use of it is a switch that feels dead on a phone. The vendored
 * `ui/` and the wrapper itself are exempt by path; so is an import of
 * `@/components/ui/switch` anywhere else.
 *
 * Usage:
 *   pnpm audit:raw-switches           # report (always exits 0)
 *   pnpm audit:raw-switches --list    # every finding
 *   pnpm audit:raw-switches --check   # the gate — exits 1 above the baseline
 */
import { blankComments, runFileAudit, isVendoredUi } from "./lib/audit-kit";
import { templateOnly, type Hit } from "./lib/audit-matchers";

/**
 * ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts.
 *
 * 2026-11-30 (Apple platform session 14) — measured **45** tags and 4 imports;
 * every use moved to `<AppSwitch>` the same day: **0**.
 */
const BASELINE = 0;

const WRAPPER = "app/components/App/Switch.vue";

function findRawSwitches(src: string): { hits: Hit[]; allowed: number } {
  const raw = src.split("\n");
  const tpl = blankComments(templateOnly(src), "vue").split("\n");
  const hits: Hit[] = [];
  tpl.forEach((line, i) => {
    if (/<Switch(?=[\s>/]|$)/.test(line)) hits.push({ line: i + 1, text: (raw[i] ?? "").trim().slice(0, 110) });
  });
  raw.forEach((line, i) => {
    if (/from\s+["']@\/components\/ui\/switch["']/.test(line)) hits.push({ line: i + 1, text: line.trim().slice(0, 110) });
  });
  return { hits, allowed: 0 };
}

runFileAudit({
  name: "raw-switches",
  script: "audit-raw-switches.ts",
  baseline: BASELINE,
  globs: ["app/**/*.vue", "core/app/**/*.vue"],
  scan: (src) => findRawSwitches(src),
  exclude: (file) => isVendoredUi(file) || file === WRAPPER,
  fix: ["Use `<AppSwitch>` (same props and events) — it ticks on iPhone; the stock `<Switch>` does not."],
});
