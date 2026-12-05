/**
 * Replay keys for the funds money paths (docs/spec-funds.md §2, "Unique key
 * for replay safety"; docs/plan-funds-and-ar.md §9 Phase 1 follow-up).
 *
 * Two deliveries of one Stripe event at the same instant, or two clicks on
 * assessment publish, can each pass the app's "already booked?" read before
 * either writes. The database has to refuse the second copy. Directus's fields
 * API declares only single-field unique constraints (no composite or partial
 * indexes), so each table gets one nullable unique string the app computes
 * (core/shared/funds/dedupe.ts):
 *
 *   payment_allocations.dedupe_key   pay:<transaction>:<charge|credit>
 *                                    refund:<refund_ref>:<charge|credit:<fund>>
 *                                    credit_applied:<transaction>:<held cents before>:<charge|credit>
 *   payment_requests.dedupe_key      assessment:<key>:<member>:<unit>:<installment>
 *                                    null for every other charge (UNIQUE allows many NULLs)
 *
 * Additive only: two fields, nullable, unique. Before uniqueness is set on a
 * field that already exists, the script checks that no two rows share a
 * non-null value, and stops if any do. No backfill: every organization on the
 * instance is test data, and rows written before the keys carry null.
 *
 * After it runs, set FUNDS_DEDUPE_KEYS=1 in the app's and the billing worker's
 * environment: until then the app writes no key (the fields would not exist).
 *
 * No permissions: payment_allocations has no policy entry (permission level
 * none); payment_requests is written by routes on the app's token, and Admin's
 * full access covers the new field.
 *
 * Run with: pnpm create:funds-dedupe   (add --dry-run to report only)
 * Then:     pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token),
 *           payment_allocations (pnpm create:funds), payment_requests.
 * Idempotent: a field is created only when absent, and made unique only when
 * it is not already.
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing required environment variables:");
  console.error("   - DIRECTUS_URL");
  console.error("   - DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const FIELD = "dedupe_key";
const MAX_KEY_LENGTH = 255;

const TARGETS: Array<{ collection: string; note: string }> = [
  {
    collection: "payment_allocations",
    note: "Replay key (core/shared/funds/dedupe.ts): pay:<transaction>:<charge|credit>, refund:<refund_ref>:<charge|credit:<fund>>, credit_applied:<transaction>:<held cents>:<charge|credit>. A second copy of a row is refused.",
  },
  {
    collection: "payment_requests",
    note: "Replay key for assessment-published charges (assessment:<key>:<member>:<unit>:<installment>); null for every other charge.",
  },
];

const would = (what: string) => console.log(`   🔎 would ${what}`);

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const response = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`,
      ...options.headers,
    },
  });
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`HTTP ${response.status}: ${error}`);
  }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function readOrNull(endpoint: string): Promise<any | null> {
  try {
    return (await directusFetch(endpoint))?.data ?? null;
  } catch {
    return null;
  }
}

async function requireCollection(collection: string, script: string): Promise<void> {
  if (!(await readOrNull(`/collections/${collection}`))) {
    throw new Error(`${collection} does not exist. Run ${script} first.`);
  }
}

/** Non-null values held by more than one row (a unique constraint would fail on them). */
async function duplicateValues(collection: string): Promise<Array<{ value: string; count: number }>> {
  const qs = new URLSearchParams({
    "aggregate[count]": "*",
    "groupBy[]": FIELD,
    [`filter[${FIELD}][_nnull]`]: "true",
    limit: "-1",
  });
  const groups = ((await directusFetch(`/items/${collection}?${qs}`))?.data ?? []) as Array<Record<string, any>>;
  return groups
    .map((g) => ({ value: String(g[FIELD]), count: Number(g.count?.["*"] ?? g.count ?? 0) }))
    .filter((g) => g.count > 1);
}

async function rowCount(collection: string): Promise<number> {
  const rows = (await directusFetch(`/items/${collection}?aggregate[count]=*`))?.data ?? [];
  return Number(rows[0]?.count?.["*"] ?? rows[0]?.count ?? 0);
}

async function ensureKey(collection: string, note: string): Promise<void> {
  console.log(`\n🔑 ${collection}.${FIELD}`);
  const field = await readOrNull(`/fields/${collection}/${FIELD}`);

  if (!field) {
    // A new field: every row reads null, so nothing can collide.
    const rows = await rowCount(collection);
    console.log(`   field absent; ${rows} existing row(s) would read null, so no value collides`);
    const config = {
      field: FIELD,
      type: "string",
      schema: { is_nullable: true, is_unique: true, max_length: MAX_KEY_LENGTH },
      meta: { interface: "input", hidden: true, readonly: true, width: "full", note },
    };
    if (DRY_RUN) return would(`create field ${collection}.${FIELD} (string ≤ ${MAX_KEY_LENGTH}, nullable, unique)`);
    await directusFetch(`/fields/${collection}`, { method: "POST", body: JSON.stringify(config) });
    console.log(`   ✅ Created field: ${collection}.${FIELD} (nullable, unique)`);
    return;
  }

  if (field.schema?.is_unique === true) {
    console.log(`   ⏭️  ${collection}.${FIELD} already exists and is unique, skipping`);
    return;
  }

  const dupes = await duplicateValues(collection);
  if (dupes.length) {
    console.log(`   ❌ ${dupes.length} value(s) are held by more than one row; uniqueness NOT set:`);
    for (const d of dupes.slice(0, 20)) console.log(`      ${d.value} × ${d.count}`);
    throw new Error(`${collection}.${FIELD} has duplicate values; resolve them, then run again`);
  }
  console.log("   field exists without uniqueness; no two rows share a non-null value");
  if (DRY_RUN) return would(`make ${collection}.${FIELD} unique (and nullable)`);
  await directusFetch(`/fields/${collection}/${FIELD}`, {
    method: "PATCH",
    body: JSON.stringify({ schema: { is_unique: true, is_nullable: true } }),
  });
  console.log(`   ✅ Made ${collection}.${FIELD} unique`);
}

async function reportIntentUniqueness(): Promise<void> {
  console.log("\n🔍 payment_transactions.stripe_payment_intent_id (read only)");
  const field = await readOrNull("/fields/payment_transactions/stripe_payment_intent_id");
  const unique = field?.schema?.is_unique === true;
  console.log(`   ${unique ? "UNIQUE" : "NOT unique"} on this instance (schema.is_unique=${field?.schema?.is_unique}).`);
  if (!unique) console.log("   The webhook's and record.post.ts's replay handling relies on it; this script does not change it.");
}

async function main(): Promise<void> {
  console.log(`🚀 Funds replay keys${DRY_RUN ? " (dry run)" : ""}`);
  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);
  await requireCollection("payment_allocations", "pnpm create:funds");
  await requireCollection("payment_requests", "its setup script");
  for (const t of TARGETS) await ensureKey(t.collection, t.note);
  await reportIntentUniqueness();
  console.log("\n🔐 Permissions: none changed.");
  console.log(
    DRY_RUN
      ? "\n✅ Dry run complete. Nothing was written."
      : "\n✅ Done. Next: pnpm generate:types, then set FUNDS_DEDUPE_KEYS=1 for the app and the billing worker.",
  );
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
