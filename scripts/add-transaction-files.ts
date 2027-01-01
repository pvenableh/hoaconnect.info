/**
 * The schema for documents on past bank rows, applied once
 * (docs/spec-transaction-files.md §3): `transaction_files` and
 * `transaction_file_rows`. The work is in scripts/lib/transaction-files-fields.ts.
 *
 * Run with: pnpm add:transaction-files            (dry run: reads only)
 *           pnpm add:transaction-files --apply    (writes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 *
 * After the apply: `pnpm snapshot:layout` (the app reads the new collections
 * only once the layout knows them), then `pnpm generate:types`.
 */
import { runTransactionFilesFields, type TransactionFilesApi } from "./lib/transaction-files-fields";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const api: TransactionFilesApi = async (path, init = {}) => {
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

console.log(`🚀 add-transaction-files${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
console.log(`📡 ${DIRECTUS_URL}`);

runTransactionFilesFields({ api, apply: APPLY })
  .then(({ changes }) => {
    console.log(`\n✅ Done: ${changes.length} change(s)${APPLY ? " made" : " would be made"}.`);
    console.log("After the apply: pnpm snapshot:layout, then pnpm generate:types.");
  })
  .catch((e) => {
    console.error("❌", e instanceof Error ? e.message : e);
    process.exit(1);
  });
