#!/usr/bin/env npx tsx
/**
 * AI marks audit — a component that calls a model route carries the cost mark
 * (`<AiSpendMark>`), or says why not with `allow-ai-mark: <reason>`
 * (docs/plan-ai-companion.md §3.4). A GATE AT 0.
 *
 * The routes are not listed here: they are every server route that calls a model,
 * found the way `audit:ai-access` finds them, so a new model route is covered the
 * day it is written. Calls through composables are followed to a fixed point.
 * What this cannot see (it checks a file, not each button; a URL built from
 * pieces; a function handed down as a prop; embeddings at publish) is set out in
 * the header of `findUnmarkedAiCall`, in scripts/lib/audit-matchers.ts.
 *
 * Usage:
 *   pnpm audit:ai-marks           # report (always exits 0)
 *   pnpm audit:ai-marks --list    # every finding
 *   pnpm audit:ai-marks --check   # the gate — exits 1 above the baseline
 */
import { isVendoredUi, readRepoFile, runFileAudit, trackedFiles } from "./lib/audit-kit";
import {
  AI_SEED_WRAPPERS,
  aiMarkContext,
  aiWrappersIn,
  callsModel,
  findUnmarkedAiCall,
  serverRouteUrl,
  type AiWrapper,
} from "./lib/audit-matchers";

/** ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts. */
const BASELINE = 0;

const isClient = (f: string) => /(^|\/)app\//.test(f) && !isVendoredUi(f) && !/(^|\/)(tests?|__tests__)\//.test(f);

// Every server route that calls a model, as the URL a client would name.
const urls = trackedFiles(["*server/api/*.ts", "*server/routes/*.ts"]).flatMap((file) => {
  const url = serverRouteUrl(file);
  return url && callsModel(readRepoFile(file)) ? [url] : [];
});

// Composables and helpers that reach those routes, and anything that reaches them.
const modules = trackedFiles(["*.ts"])
  .filter((f) => isClient(f) && !f.endsWith(".d.ts"))
  .map((file) => ({ file, src: readRepoFile(file) }));
let wrappers: AiWrapper[] = [...AI_SEED_WRAPPERS];
for (let pass = 0; pass < 6; pass += 1) {
  const ctx = aiMarkContext(urls, wrappers);
  const next = [...wrappers];
  for (const m of modules) {
    for (const w of aiWrappersIn(m.src, ctx)) if (!next.some((n) => n.use === w.use && n.name === w.name)) next.push(w);
  }
  if (next.length === wrappers.length) break;
  wrappers = next;
}
const ctx = aiMarkContext(urls, wrappers);

runFileAudit({
  name: "ai-marks",
  script: "audit-ai-marks.ts",
  baseline: BASELINE,
  globs: ["*.vue"],
  exclude: (f) => !isClient(f),
  scan: (src, file) => findUnmarkedAiCall(src, file, ctx),
  note: `${urls.length} model routes · ${wrappers.length - AI_SEED_WRAPPERS.length} wrappers followed`,
  fix: [
    "Put `<AiSpendMark />` beside the control whose press spends credits (app/components/ai/AiSpendMark.vue).",
    "A control that is free gets no mark; a records answer, Worth a look and guided search say so with `<AiFreeMark />`.",
    "A component with no paid button of its own, or whose mark sits in the child that has it, carries `allow-ai-mark: <why>`.",
  ],
});
