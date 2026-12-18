/**
 * Stamps `directus_files.tone` on photos uploaded before it existed
 * (docs/plan-liquid-glass-v2.md, P3). Metadata only: one PATCH /files/:id with
 * `{ tone }` and nothing else. No file bytes are replaced and nothing is mailed.
 * Needs the field (pnpm add:file-tone-field) first.
 *
 *   pnpm backfill:file-tone               dry run, the default: counts and tones, writes nothing
 *   pnpm backfill:file-tone -- --write    writes
 *
 * Images only (jpeg, png, webp, avif, tiff); files that already have a tone are
 * skipped, so a second run changes nothing. No file names are printed.
 */
import { imageTone } from "../core/server/utils/image-optimize";

const URL_ = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const WRITE = process.argv.includes("--write");
const PAGE = 100;

if (!URL_ || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const headers = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };
const TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/tiff"];

async function main() {
  console.log(`Directus: ${new URL(URL_!).host} · ${WRITE ? "WRITE" : "dry run"}`);
  const probe = await fetch(`${URL_}/fields/directus_files/tone`, { headers });
  if (probe.status !== 200) {
    console.error("❌ directus_files.tone does not exist yet. Run pnpm add:file-tone-field first.");
    process.exit(1);
  }
  const counts = { light: 0, dark: 0, unreadable: 0, failed: 0 };
  // Rows still matching the filter after this pass (all of them in a dry run), so the next page starts past them.
  let kept = 0;
  for (;;) {
    const q = new URLSearchParams({
      fields: "id,type",
      limit: String(PAGE),
      sort: "id",
      offset: String(kept),
      "filter[_and][0][tone][_null]": "true",
      "filter[_and][1][type][_in]": TYPES.join(","),
    });
    const res = await fetch(`${URL_}/files?${q}`, { headers });
    if (!res.ok) throw new Error(`${res.status} listing files`);
    const rows = ((await res.json()).data ?? []) as { id: string }[];
    if (!rows.length) break;
    for (const row of rows) {
      try {
        const asset = await fetch(`${URL_}/assets/${row.id}`, { headers });
        if (!asset.ok) { counts.failed++; kept++; continue; }
        const tone = await imageTone(Buffer.from(await asset.arrayBuffer()));
        if (!tone) { counts.unreadable++; kept++; continue; }
        counts[tone]++;
        if (!WRITE) kept++;
        else {
          const patch = await fetch(`${URL_}/files/${row.id}`, { method: "PATCH", headers, body: JSON.stringify({ tone }) });
          if (!patch.ok) { counts[tone]--; counts.failed++; kept++; }
        }
      } catch {
        counts.failed++;
        kept++;
      }
    }
    if (rows.length < PAGE) break;
  }
  console.log(`${WRITE ? "Written" : "Would write"}: light ${counts.light}, dark ${counts.dark}; unreadable ${counts.unreadable}; failed ${counts.failed}`);
  if (!WRITE) console.log("(dry run) Nothing written. Add --write to apply.");
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
