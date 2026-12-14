/**
 * PB.11's schema change, applied once (docs/spec-past-books.md §15 PB.11):
 * the past books helper's grants (`past_helpers`), notes on past rows
 * (`past_row_notes`), `bank_row_lines.suggested_by` and the `helper` choice on
 * `bank_row_lines.suggested_from`. The work is in scripts/lib/past-helpers-fields.ts.
 *
 * Run with: pnpm add:past-helpers            (dry run: reads only)
 *           pnpm add:past-helpers --apply    (writes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 *
 * After the apply: `pnpm snapshot:layout` (the app reads the new collections
 * and field only once the layout knows them), then `pnpm generate:types`.
 */
import { runPastHelpersFields, type PastHelpersApi } from "./lib/past-helpers-fields";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const api: PastHelpersApi = async (path, init = {}) => {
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

console.log(`🚀 add-past-helpers${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
console.log(`📡 ${DIRECTUS_URL}`);

runPastHelpersFields({ api, apply: APPLY })
  .then(({ changes }) => {
    console.log(`\n✅ Done: ${changes.length} change(s)${APPLY ? " made" : " would be made"}.`);
    console.log("After the apply: pnpm snapshot:layout, then pnpm generate:types.");
  })
  .catch((e) => {
    console.error("❌", e instanceof Error ? e.message : e);
    process.exit(1);
  });
