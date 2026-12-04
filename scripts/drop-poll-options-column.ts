/**
 * Drop the JSON `options` field from hoa_polls (docs/spec-decisions.md, step 6).
 *
 * Options live in `hoa_poll_options`. Nothing reads the JSON column any more
 * (decision reads, the presentation live slide, reminders and closing all read
 * rows); the create and options routes still write a mirror because the column
 * is NOT NULL and required until this runs. Once it has run those two
 * writes name a field that is gone, so they come out in the same step: apply
 * the prepared change that removes `optionsMirror` (create.post.ts,
 * options.put.ts) right after this script, before anyone creates or edits a
 * draft decision.
 *
 * Refuses while any poll has no option row (run `pnpm migrate:poll-options`
 * first). Deleting a field drops the column and its data: there is no undo.
 *
 * Run with: pnpm drop:poll-options-column --dry-run   (report only)
 *           pnpm drop:poll-options-column             (the operator, once approved)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 * Idempotent: when the field is already gone it says so and does nothing.
 */
import { planOptionsColumnDrop } from "./lib/poll-options-column";

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing required environment variables:");
  console.error("   - DIRECTUS_URL");
  console.error("   - DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const response = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, ...options.headers },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function main(): Promise<void> {
  console.log(`🧹 hoa_polls.options (JSON) ${DRY_RUN ? "— dry run, nothing is changed" : ""}\n`);
  const field = await directusFetch("/fields/hoa_polls/options").catch(() => null);
  if (!field?.data) {
    console.log("⏭️  hoa_polls.options is already gone. Nothing to do.");
    return;
  }
  const f = field.data;
  console.log(`   Field: type ${f.type}, nullable ${f.schema?.is_nullable}, required ${f.meta?.required === true}`);

  const polls = (await directusFetch("/items/hoa_polls?fields=id,title&limit=-1"))?.data ?? [];
  const rows = (await directusFetch("/items/hoa_poll_options?fields=poll&limit=-1"))?.data ?? [];
  const plan = planOptionsColumnDrop(polls, rows);
  console.log(`   Polls: ${plan.polls}; option rows: ${plan.optionRows}`);
  if (plan.blocked.length) {
    console.log(`\n❌ ${plan.blocked.length} poll(s) have no option rows, and would lose their options:`);
    for (const p of plan.blocked) console.log(`   - ${p.id} ${JSON.stringify(p.title)}`);
    console.log("\n   Run `pnpm migrate:poll-options` first.");
    process.exit(1);
  }

  if (DRY_RUN) {
    console.log("\n📋 Would delete field hoa_polls.options (the column and its data).");
    console.log("\n💡 To apply: pnpm drop:poll-options-column, then pnpm generate:types.");
    return;
  }
  await directusFetch("/fields/hoa_polls/options", { method: "DELETE" });
  console.log("\n🗑️  Deleted field hoa_polls.options.");
  console.log("\n📌 Next: pnpm generate:types, and remove the optionsMirror writes.");
}

main().catch((e) => {
  console.error("\n❌", e?.message ?? e);
  process.exit(1);
});
