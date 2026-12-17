/**
 * Stripe Financial Connections bank feed (docs/spec-bank-feed-stripe.md §3).
 *
 *   hoa_connections   provider gains stripe_fc, plus syncing_since,
 *                     last_attempt_at, deactivates_on
 *
 * Additive only: nothing is dropped, renamed or rewritten. No new collection,
 * no permissions, no seeds. A stripe_fc row uses the existing bank columns
 * otherwise.
 *
 * Run with: pnpm add:bank-stripe            (dry run: reports only)
 *           pnpm add:bank-stripe --apply    (writes)
 * Then:     pnpm generate:types && pnpm snapshot:layout
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_connections
 *           with the bank feed fields (create:connections, create:bank).
 * Idempotent: everything is added only when absent.
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing required environment variables:");
  console.error("   - DIRECTUS_URL");
  console.error("   - DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const COLLECTION = "hoa_connections";
const PROVIDER = { text: "Stripe Financial Connections", value: "stripe_fc" };

const FIELDS: { field: string; type: "timestamp" | "date"; note: string }[] = [
  { field: "syncing_since", type: "timestamp", note: "Set while a sync runs, so a second one waits." },
  { field: "last_attempt_at", type: "timestamp", note: "The last sync attempt, whether or not it worked." },
  { field: "deactivates_on", type: "date", note: "When the bank connection expires unless an admin reconnects it." },
];

/** The parsed body, or null on 404 (and 403, which Directus answers for a missing field). */
async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const response = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}` },
  });
  if (!options.method && (response.status === 403 || response.status === 404)) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function addProviderChoice(): Promise<void> {
  const current = await directusFetch(`/fields/${COLLECTION}/provider`);
  if (!current) throw new Error(`${COLLECTION}.provider does not exist. Run create:connections first.`);
  const choices: { text: string; value: string }[] = current.data?.meta?.options?.choices ?? [];
  if (choices.some((c) => c.value === PROVIDER.value)) {
    console.log(`   ⏭️  ${COLLECTION}.provider already offers ${PROVIDER.value}, skipping`);
    return;
  }
  if (!APPLY) {
    console.log(`   🔎 would add choice ${PROVIDER.value} to ${COLLECTION}.provider`);
    return;
  }
  await directusFetch(`/fields/${COLLECTION}/provider`, {
    method: "PATCH",
    body: JSON.stringify({ meta: { options: { ...(current.data?.meta?.options ?? {}), choices: [...choices, PROVIDER] } } }),
  });
  console.log(`   ✅ Added choice ${PROVIDER.value} to ${COLLECTION}.provider`);
}

async function addField({ field, type, note }: (typeof FIELDS)[number]): Promise<void> {
  if (await directusFetch(`/fields/${COLLECTION}/${field}`)) {
    console.log(`   ⏭️  ${COLLECTION}.${field} already exists, skipping`);
    return;
  }
  if (!APPLY) {
    console.log(`   🔎 would create field ${COLLECTION}.${field} (${type}, null)`);
    return;
  }
  await directusFetch(`/fields/${COLLECTION}`, {
    method: "POST",
    body: JSON.stringify({ field, type, schema: { is_nullable: true }, meta: { interface: "datetime", readonly: true, width: "half", note } }),
  });
  console.log(`   ✅ Created field: ${COLLECTION}.${field}`);
}

async function main(): Promise<void> {
  console.log(`🚀 Bank feed: Stripe Financial Connections${APPLY ? "" : " (dry run)"}`);
  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);
  console.log(`\n🔌 ${COLLECTION}`);
  await addProviderChoice();
  for (const f of FIELDS) await addField(f);
  console.log(APPLY ? "\n✅ Done. Next: pnpm generate:types && pnpm snapshot:layout." : "\n✅ Dry run complete. Nothing was written. Rerun with --apply.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
