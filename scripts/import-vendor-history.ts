/**
 * Import vendors, people, proposals and contracts from a folder, once its
 * schema is there (docs/spec-vendor-history.md). The work and its rules are in
 * scripts/lib/vendor-import.ts.
 *
 * Run with: pnpm import:vendor-history <list.json>            (dry run: reads only)
 *           pnpm import:vendor-history <list.json> --apply    (writes)
 * File names in the list are relative to the list. Running it again adds nothing twice.
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 */
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { importVendors, type ImportApi } from "./lib/vendor-import";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");
const list = process.argv.slice(2).find((a) => !a.startsWith("--"));
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Before the schema is there a dry run reads the new collections as empty. */
const NEW = /^\/items\/(vendor_contacts|vendor_records|vendor_record_payments)\?/;

async function main() {
  if (!DIRECTUS_URL || !TOKEN || !list) throw new Error("Usage: pnpm import:vendor-history <list.json> [--apply]");
  const api: ImportApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    if (!APPLY && method !== "GET") throw new Error(`Dry run: refused ${method} ${path}`);
    const form = init.body instanceof FormData;
    const send = () => fetch(`${DIRECTUS_URL}${path}`, {
      method,
      headers: { Authorization: `Bearer ${TOKEN}`, ...(form ? {} : { "Content-Type": "application/json" }) },
      ...(init.body === undefined ? {} : { body: form ? (init.body as FormData) : JSON.stringify(init.body) }),
    });
    // The live site shares this server: write gently, and wait when it says it is busy.
    // A 503 "under pressure" is refused before it is handled, so sending it again adds nothing twice.
    if (method !== "GET") await sleep(200);
    let res = await send();
    for (let wait = 5_000; res.status === 503 && wait <= 40_000; wait *= 2) {
      console.log(`⏳ The server is busy; waiting ${wait / 1000} seconds`);
      await sleep(wait);
      res = await send();
    }
    if (!APPLY && res.status === 403 && NEW.test(path)) return [];
    if (!APPLY && res.status === 403 && path.startsWith("/items/hoa_vendors?")) return api(path.replace(",services,referred_by", ""));
    if (!res.ok) throw new Error(`${method} ${path.split("?")[0]}: HTTP ${res.status} ${await res.text()}`);
    const text = await res.text();
    return text ? JSON.parse(text).data : null;
  };
  const manifest = JSON.parse(await readFile(list, "utf8"));
  const { counts, used, community } = await importVendors({ api, manifest, apply: APPLY, read: (f) => readFile(resolve(dirname(list), f)) });
  console.log(`\n${APPLY ? "✅ Imported into" : "🔎 Dry run for"} ${community}:`, counts, `${(used / 1e6).toFixed(1)} MB of files`);
}
main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
