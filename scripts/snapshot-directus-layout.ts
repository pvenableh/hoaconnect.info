/**
 * Save the Directus layout the batch reader needs (relations, decimal scales,
 * every collection's fields) to core/server/generated/directus-layout.json.
 *
 *   pnpm snapshot:layout
 *
 * Why: without it, every new server instance reads the whole layout from
 * Directus on its first request (about 300 KB, and enough work that Directus
 * turned other requests away "under pressure"). With it, an instance starts
 * from this file and reads the live layout later, off the busy start
 * (directus-graphql.ts). Run it after a schema change, with generate:types.
 *
 * Reads only. The file holds names and types, no data and no secrets.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { LAYOUT_QUERY, layoutOf } from "../core/server/utils/directus-layout";

async function main() {
  const url = process.env.DIRECTUS_URL?.replace(/\/$/, "");
  const token = process.env.DIRECTUS_STATIC_TOKEN;
  if (!url || !token) throw new Error("DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required");
  const res = await fetch(`${url}/graphql/system`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ query: LAYOUT_QUERY }),
  });
  const body = (await res.json()) as any;
  if (!res.ok || body?.errors?.length || !body?.data?.relations) throw new Error(`layout read failed: ${res.status} ${JSON.stringify(body?.errors ?? "").slice(0, 300)}`);
  const layout = layoutOf(body.data.relations, body.data.fields ?? []);
  const out = resolve(import.meta.dirname, "../core/server/generated/directus-layout.json");
  const text = JSON.stringify(layout);
  writeFileSync(out, text + "\n");
  console.log(`Saved ${Object.keys(layout.fields).length} collections, ${Object.keys(layout.m2o).length} relations, ${Object.keys(layout.decimals).length} decimals (${Math.round(text.length / 1024)} KB) to ${out}`);
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
