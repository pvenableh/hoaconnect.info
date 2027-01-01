/**
 * Adds the three fields behind "missing papers" on past meetings. The work is in
 * scripts/lib/meeting-paper-fields.ts.
 *
 * Run with: pnpm add:meeting-paper-fields            (dry run: reads only)
 *           pnpm add:meeting-paper-fields --apply    (writes; only on Peter's own yes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 * After the apply: pnpm snapshot:layout (batched reads drop fields it does not know).
 */
import { runMeetingPaperFields, type MeetingPaperFieldsApi } from "./lib/meeting-paper-fields";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const api: MeetingPaperFieldsApi = async (path, init = {}) => {
  const method = init.method ?? "GET";
  if (!APPLY && method !== "GET") throw new Error(`Dry run: refused ${method} ${path}`);
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text).data : null;
};

console.log(`🚀 add-meeting-paper-fields${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
runMeetingPaperFields({ api, apply: APPLY })
  .then((changes) => console.log(`\n✅ Done: ${changes.length} change(s)${APPLY ? " made" : " would be made"}.`))
  .catch((e) => {
    console.error("❌", e instanceof Error ? e.message : e);
    process.exit(1);
  });
