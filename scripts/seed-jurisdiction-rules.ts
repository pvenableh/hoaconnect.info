/**
 * Seeds the `jurisdiction_rules` table from data/jurisdiction-rules.json
 * (docs/spec-month-close.md §10.1). Reviewed like code; the app reads only the
 * collection. Adds missing rows only: a row is found by jurisdiction, kind, rule
 * and effective_from, and an existing row is never changed (a changed statute is
 * a new row with a new effective_from).
 *
 * Run with: pnpm seed:jurisdiction-rules            (dry run: reads only)
 *           pnpm seed:jurisdiction-rules --apply    (writes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN. Touches no other collection.
 */
import { readFileSync } from "node:fs";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");
if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function api(path: string, method = "GET", body?: unknown): Promise<any> {
  if (!APPLY && method !== "GET") throw new Error(`Dry run: refused ${method} ${path}`);
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${method} ${path.split("?")[0]}: HTTP ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text).data : null;
}

const rows: any[] = JSON.parse(readFileSync(new URL("../data/jurisdiction-rules.json", import.meta.url), "utf8"));
console.log(`🚀 seed-jurisdiction-rules${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);

let have: any[] = [];
try {
  have = await api("/items/jurisdiction_rules?limit=-1&fields=jurisdiction,community_kind,rule,effective_from");
} catch (e) {
  // Before the schema apply the collection is not there: a dry run says so and lists every row.
  if (APPLY) throw e;
  console.log("   ℹ️  jurisdiction_rules does not exist yet (run pnpm add:fund-ledger --apply first)");
}
let added = 0;
for (const r of rows) {
  const name = `${r.jurisdiction} ${r.community_kind} ${r.rule} from ${r.effective_from}`;
  if (have.some((h) => h.jurisdiction === r.jurisdiction && h.community_kind === r.community_kind && h.rule === r.rule && String(h.effective_from).slice(0, 10) === r.effective_from)) {
    console.log(`   ⏭️  ${name} exists`);
    continue;
  }
  added++;
  if (!APPLY) console.log(`   🔎 would add ${name}`);
  else {
    await api("/items/jurisdiction_rules", "POST", r);
    console.log(`   ✅ added ${name}`);
  }
}
console.log(`\n✅ Done: ${added} row(s)${APPLY ? " added" : " would be added"}.`);
