#!/usr/bin/env npx tsx
/**
 * AI access audit — every server route that calls a model, or sits under
 * `api/ai/`, asks who may use it (docs/plan-ai-access.md §4 P2). A GATE AT 0.
 *
 * Usage:
 *   pnpm audit:ai-access           # report (always exits 0)
 *   pnpm audit:ai-access --list    # every finding
 *   pnpm audit:ai-access --check   # the gate — exits 1 above the baseline
 */
import { runFileAudit } from "./lib/audit-kit";
import { findUngatedAiRoute } from "./lib/audit-matchers";

/** ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts. */
const BASELINE = 0;

runFileAudit({
  name: "ai-access",
  script: "audit-ai-access.ts",
  baseline: BASELINE,
  // git pathspecs: `*` crosses `/`, so these cover every layer's routes.
  globs: ["*server/api/*.ts", "*server/routes/*.ts"],
  scan: findUngatedAiRoute,
  fix: [
    'Call `requireAiAccess(event, "<surface>", orgId)` after the route\'s role gate (core/server/utils/ai-access.ts).',
    "A route that acts for no person (a cron) carries `// allow-ai-access: <why>`.",
  ],
});
