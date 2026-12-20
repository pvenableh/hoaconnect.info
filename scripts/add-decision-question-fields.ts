/**
 * The two fields slice 4 of the decision track waits on
 * (docs/spec-decision-track.md, "more for members to do"):
 *
 *   hoa_comments.option_id  the option a question on a decision is about (its key)
 *   hoa_polls.shared_at     when a draft was shared as "Coming to a vote"
 *
 * No permissions here: decision comments and shared drafts are read and
 * written by routes with the app's token.
 *
 * Run with: pnpm create:decision-questions   (add --dry-run to report only)
 * Then:     pnpm generate:types, pnpm snapshot:layout
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 * Idempotent: a field is created only when absent.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required");
  process.exit(1);
}

const FIELDS = [
  {
    collection: "hoa_comments",
    field: "option_id",
    type: "string",
    schema: { is_nullable: true },
    meta: { interface: "input", width: "half", note: "Decisions: the key of the option a question is about." },
  },
  {
    collection: "hoa_polls",
    field: "shared_at",
    type: "timestamp",
    schema: { is_nullable: true },
    meta: { interface: "datetime", display: "datetime", width: "half", readonly: true, note: "When a draft was shared as Coming to a vote." },
  },
];

const request = (endpoint: string, init: RequestInit = {}) =>
  fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}` },
  });

async function main() {
  for (const { collection, ...config } of FIELDS) {
    const name = `${collection}.${config.field}`;
    const there = await request(`/fields/${collection}/${config.field}`);
    if (there.ok) {
      console.log(`   ⏭️  ${name} already exists, skipping`);
      continue;
    }
    if (DRY_RUN) {
      console.log(`   🔎 would create field ${name} (${config.type})`);
      continue;
    }
    const made = await request(`/fields/${collection}`, { method: "POST", body: JSON.stringify(config) });
    if (!made.ok) throw new Error(`${name}: HTTP ${made.status}: ${await made.text()}`);
    console.log(`   ✅ Created field: ${name}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
