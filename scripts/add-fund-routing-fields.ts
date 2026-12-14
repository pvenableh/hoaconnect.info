/**
 * Phase 6's schema change, applied once (package 6.1a,
 * docs/spec-fund-routing.md §9): the law each community follows, the fund
 * routing fields, the `payout_accounts` and `route_runs` collections, and
 * `fl_718` on 1033 Lenox and payments-test where the law is empty. The work is
 * in scripts/lib/fund-routing-fields.ts.
 *
 * Run with: pnpm add:fund-routing-fields            (dry run: reads only)
 *           pnpm add:fund-routing-fields --apply    (writes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 *
 * If an apply stops part way (Directus answers 503 "Under pressure" at times),
 * run it again: every step checks first, so a stopped apply is safe to rerun
 * and only does what is left.
 *
 * After the apply: `pnpm snapshot:layout` (the app reads the new collections
 * and fields only once the layout knows them), then `pnpm generate:types`.
 */
import { runFundRoutingFields, type FundRoutingApi } from "./lib/fund-routing-fields";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const api: FundRoutingApi = async (path, init = {}) => {
  const method = init.method ?? "GET";
  if (!APPLY && method !== "GET") throw new Error(`Dry run: refused ${method} ${path}`);
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (!res.ok) throw new Error(`${method} ${path.split("?")[0]}: HTTP ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text).data : null;
};

console.log(`🚀 add-fund-routing-fields${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
console.log(`📡 ${DIRECTUS_URL}`);

runFundRoutingFields({ api, apply: APPLY })
  .then(({ changes }) => {
    console.log(`\n✅ Done: ${changes.length} change(s)${APPLY ? " made" : " would be made"}.`);
    console.log("After the apply: pnpm snapshot:layout, then pnpm generate:types.");
  })
  .catch((e) => {
    console.error("❌", e instanceof Error ? e.message : e);
    process.exit(1);
  });
