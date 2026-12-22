/**
 * The fund ledger's schema change, applied once (package L.0,
 * docs/plan-fund-ledger.md). The work is in scripts/lib/fund-ledger-fields.ts.
 *
 * Run with: pnpm add:fund-ledger            (dry run: reads only)
 *           pnpm add:fund-ledger --apply    (writes; only on Peter's own yes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 *
 * Only adds collections and fields; no permission row; no row of an existing
 * collection is read or written. After the apply: `pnpm generate:types`, then
 * `pnpm snapshot:layout` (batched reads drop fields the snapshot does not know),
 * then `pnpm seed:jurisdiction-rules --apply`.
 */
import { runFundLedgerFields, type FundLedgerApi } from "./lib/fund-ledger-fields";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const api: FundLedgerApi = async (path, init = {}) => {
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

console.log(`🚀 add-fund-ledger${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
console.log(`📡 ${DIRECTUS_URL}`);

runFundLedgerFields({ api, apply: APPLY })
  .then(({ changes }) => {
    console.log(`\n✅ Done: ${changes.length} change(s)${APPLY ? " made" : " would be made"}.`);
    console.log("After the apply: pnpm generate:types, pnpm snapshot:layout, pnpm seed:jurisdiction-rules --apply.");
  })
  .catch((e) => {
    console.error("❌", e instanceof Error ? e.message : e);
    process.exit(1);
  });
