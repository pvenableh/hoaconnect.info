#!/usr/bin/env npx tsx
/**
 * Page-title audit — a page on a registry route is titled with its entry's
 * label (plan-operate-first-ux §3.3: "one name per destination"). A page's
 * `<AppPageHeader title="…">` must be one of the labels of the registry entries
 * whose `path` is that page's route, so the dock, the pill, the title and Search
 * print the same word. A GATE at zero: fix the title, or tag the line
 * `allow-page-title: <why>` (within two lines above `<AppPageHeader`).
 *
 * The labels come from `core/shared/nav/registry.ts` (the only source of nav
 * entries). A page whose route has no entry is not checked.
 *
 * Usage:
 *   pnpm audit:page-title           # report (always exits 0)
 *   pnpm audit:page-title --list    # every finding
 *   pnpm audit:page-title --check   # the gate — exits 1 on any finding
 */
import { readRepoFile, runFileAudit } from "./lib/audit-kit";
import { findPageTitleMismatches, routeOfPageFile } from "./lib/audit-matchers";
import { NAV_ENTRIES } from "../core/shared/nav/registry";

/** Labels of every registry entry at each path (a query string is not part of the path). */
const LABELS = new Map<string, string[]>();
for (const e of NAV_ENTRIES) {
  const path = e.path.split("?")[0]!;
  const labels = LABELS.get(path) ?? [];
  if (!labels.includes(e.label)) labels.push(e.label);
  LABELS.set(path, labels);
}

/**
 * A route file is thin: it mounts a page body (`<PagesDashboardPage />` →
 * app/components/pages/DashboardPage.vue), and the body holds the title.
 */
function mountedBodies(src: string): string[] {
  const names = new Set([...src.matchAll(/<Pages([A-Z]\w*)\b/g)].map((m) => m[1]!));
  return [...names].map((n) => `app/components/pages/${n}.vue`);
}

runFileAudit({
  name: "page-title",
  script: "audit-page-title.ts",
  baseline: 0,
  globs: ["app/pages/**/*.vue"],
  scan: (src, file) => {
    const route = routeOfPageFile(file);
    const labels = route ? LABELS.get(route) : undefined;
    if (!labels) return { hits: [], allowed: 0 };
    const own = findPageTitleMismatches(src, labels);
    const hits = [...own.hits];
    let allowed = own.allowed;
    for (const body of mountedBodies(src)) {
      let bodySrc: string;
      try {
        bodySrc = readRepoFile(body);
      } catch {
        continue; // not a page body (a component the route file uses)
      }
      const r = findPageTitleMismatches(bodySrc, labels);
      allowed += r.allowed;
      for (const h of r.hits) hits.push({ line: h.line, text: `${body}: ${h.text}` });
    }
    return { hits, allowed };
  },
  fix: [
    "The page's <AppPageHeader title> must be its registry entry's label (core/shared/nav/registry.ts).",
    "Change the page's title to the label, not the label to suit the page. Or tag the line `allow-page-title: <why>`.",
  ],
});
