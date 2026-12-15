/**
 * Adds `fund_transfers.kind` (fund_move / bank_move) and backfills it
 * (docs/plan-payments-easy.md §15, "A transfer's kind"). The work is in
 * scripts/lib/fund-transfer-kind.ts.
 *
 * Run with: pnpm add:fund-transfer-kind            (dry run: reads only)
 *           pnpm add:fund-transfer-kind --apply    (writes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 *
 * If an apply stops part way (Directus answers 503 "Under pressure" at times),
 * run it again: every step checks first and only does what is left.
 *
 * After the apply: `pnpm snapshot:layout` (batched reads drop the field until
 * the layout knows it), then `pnpm generate:types`.
 */
import { runFundTransferKind, type TransferKindApi } from "./lib/fund-transfer-kind";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const api: TransferKindApi = async (path, init = {}) => {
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

console.log(`🚀 add-fund-transfer-kind${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
console.log(`📡 ${DIRECTUS_URL}`);

runFundTransferKind({ api, apply: APPLY })
  .then(({ changes }) => {
    console.log(`\n✅ Done: ${changes.length} change(s)${APPLY ? " made" : " would be made"}.`);
    console.log("After the apply: pnpm snapshot:layout, then pnpm generate:types.");
  })
  .catch((e) => {
    console.error("❌", e instanceof Error ? e.message : e);
    process.exit(1);
  });
