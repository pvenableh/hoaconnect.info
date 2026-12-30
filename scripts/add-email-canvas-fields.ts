/**
 * Adds `builder_canvas` to hoa_emails and hoa_email_templates (email composer
 * plan, H1). The work is in scripts/lib/email-canvas-fields.ts.
 *
 * Run with: pnpm add:email-canvas            (dry run: reads only)
 *           pnpm add:email-canvas --apply    (writes; only on Peter's own yes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 *
 * After the apply: `pnpm generate:types`, then `pnpm snapshot:layout` (batched
 * reads drop fields the snapshot does not know). The app picks the field up
 * within a minute, with no deploy.
 */
import { runEmailCanvasFields, type EmailCanvasApi } from "./lib/email-canvas-fields";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const api: EmailCanvasApi = async (path, init = {}) => {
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

console.log(`🚀 add-email-canvas-fields${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
console.log(`📡 ${DIRECTUS_URL}`);

runEmailCanvasFields({ api, apply: APPLY })
  .then(({ changes }) => console.log(`\n✅ Done: ${changes.length} change(s)${APPLY ? " made" : " would be made"}.`))
  .catch((e) => {
    console.error("❌", e instanceof Error ? e.message : e);
    process.exit(1);
  });
