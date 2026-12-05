/**
 * Receivables (docs/spec-receivables.md §2, "Records"): offline payments and
 * the deposits they are grouped into.
 *
 *   payment_deposits   one row per bank deposit: open, closed or void
 *
 * And fields on an existing collection:
 *
 *   payment_transactions   method, reference, received_on, deposit, recorded_by
 *
 * Additive only: nothing is dropped, renamed or rewritten. Existing rows keep
 * method null, which reads `online` (Stripe rows, old rows). The replay key is
 * not a field: stripe_payment_intent_id = offline_<clientKey>.
 *
 * No permissions here: no Directus policy reads or writes payment_deposits.
 * Every read and write is a route under /api/org with the app's token, so it
 * stays at permission level none. App-token creates are authored as the token's
 * user, so recorded_by is set by the route.
 *
 * Run with: pnpm create:receivables   (add --dry-run to report only)
 * Then:     pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_organizations,
 *           payment_transactions.
 * Idempotent: everything is created only when absent.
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

const METHODS = ["online", "check", "ach", "cash", "money_order", "wire", "other"] as const;
const DEPOSIT_STATUSES = ["open", "closed", "void"] as const;
const MAX_REFERENCE_LENGTH = 80;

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

async function exists(endpoint: string): Promise<boolean> {
  try {
    await directusFetch(endpoint);
    return true;
  } catch {
    return false;
  }
}

/** Collections created in this run, so a dry run knows their fields are new too. */
const plannedCollections = new Set<string>();

async function requireCollection(collection: string, script: string): Promise<void> {
  if (!(await exists(`/collections/${collection}`))) {
    throw new Error(`${collection} does not exist. Run ${script} first.`);
  }
}

async function createCollection(collection: string, meta: Record<string, any>): Promise<void> {
  if (await exists(`/collections/${collection}`)) {
    console.log(`   ⏭️  Collection ${collection} already exists, skipping`);
    return;
  }
  plannedCollections.add(collection);
  if (DRY_RUN) return would(`create collection ${collection}`);
  await directusFetch("/collections", {
    method: "POST",
    body: JSON.stringify({
      collection,
      meta,
      schema: { name: collection },
      fields: [
        { field: "id", type: "uuid", meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] }, schema: { is_primary_key: true, has_auto_increment: false } },
      ],
    }),
  });
  console.log(`   ✅ Created collection: ${collection}`);
}

async function createField(collection: string, field: string, config: Record<string, any>): Promise<void> {
  if (!plannedCollections.has(collection) && (await exists(`/fields/${collection}/${field}`))) {
    console.log(`   ⏭️  ${collection}.${field} already exists, skipping`);
    return;
  }
  if (DRY_RUN) return would(`create field ${collection}.${field} (${config.type})`);
  await directusFetch(`/fields/${collection}`, { method: "POST", body: JSON.stringify({ field, ...config }) });
  console.log(`   ✅ Created field: ${collection}.${field}`);
}

async function createRelation(config: { collection: string; field: string; related_collection: string; meta?: any; schema?: any }): Promise<void> {
  const { collection, field, related_collection } = config;
  if (!plannedCollections.has(collection) && (await exists(`/relations/${collection}/${field}`))) {
    console.log(`   ⏭️  Relation ${collection}.${field} already exists, skipping`);
    return;
  }
  if (DRY_RUN) return would(`relate ${collection}.${field} → ${related_collection} (${config.schema?.on_delete ?? "NO ACTION"})`);
  await directusFetch("/relations", { method: "POST", body: JSON.stringify(config) });
  console.log(`   ✅ Related ${collection}.${field} → ${related_collection}`);
}

const dropdown = (choices: { text: string; value: string }[], extra: Record<string, any> = {}) => ({
  interface: "select-dropdown",
  options: { choices },
  display: "labels",
  width: "half",
  ...extra,
});

const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
const choicesOf = (values: readonly string[]) => values.map((v) => ({ text: words(v), value: v }));

/** A required M2O column plus its relation. */
async function addRef(collection: string, field: string, related: string, onDelete: string, opts: { required?: boolean; note?: string; template?: string } = {}): Promise<void> {
  await createField(collection, field, {
    type: "uuid",
    schema: { is_nullable: !opts.required },
    meta: {
      interface: "select-dropdown-m2o",
      width: "half",
      display: "related-values",
      ...(opts.template ? { display_options: { template: opts.template } } : {}),
      ...(opts.required ? { required: true } : {}),
      ...(opts.note ? { note: opts.note } : {}),
    },
  });
  await createRelation({ collection, field, related_collection: related, meta: { sort_field: null }, schema: { on_delete: onDelete } });
}

async function addUserRef(collection: string, field: string, special: string[] | null, note?: string): Promise<void> {
  await createField(collection, field, {
    type: "uuid",
    schema: { is_nullable: true },
    meta: { ...(special ? { special, readonly: true, hidden: true } : {}), interface: "select-dropdown-m2o", display: "user", width: "half", ...(note ? { note } : {}) },
  });
  await createRelation({ collection, field, related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
}

const addDateCreated = (collection: string) =>
  createField(collection, "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, hidden: true } });
const addDateUpdated = (collection: string) =>
  createField(collection, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });

const money = (note?: string) => ({
  type: "decimal",
  schema: { is_nullable: true, numeric_precision: 12, numeric_scale: 2 },
  meta: { interface: "input", width: "half", options: { iconLeft: "attach_money" }, ...(note ? { note } : {}) },
});

// ── payment_deposits ────────────────────────────────────────────────────────

async function createDeposits(): Promise<void> {
  const c = "payment_deposits";
  console.log(`\n🏦 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "account_balance",
    note: "A bank deposit of offline payments. Total and count are summed from its payments, never stored. Read and written only through /api/org/receivables/deposits.",
    display_template: "{{deposit_date}} {{reference}}",
    hidden: true,
  });
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "open" },
    meta: dropdown(choicesOf(DEPOSIT_STATUSES), { note: "Closed takes no payments; void only while empty." }),
  });
  await createField(c, "deposit_date", {
    type: "date",
    schema: { is_nullable: true },
    meta: { interface: "datetime", width: "half", note: "The day it went to the bank; set on close." },
  });
  await createField(c, "bank_total", money("What the slip or bank says. Compared with the summed payments, never forced."));
  await createField(c, "reference", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_REFERENCE_LENGTH },
    meta: { interface: "input", width: "half", note: "Slip number." },
  });
  await createField(c, "notes", { type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", width: "full" } });
  await addUserRef(c, "opened_by", null);
  await addUserRef(c, "closed_by", null);
  await createField(c, "closed_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", readonly: true, width: "half" } });
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── payment_transactions ────────────────────────────────────────────────────

async function extendTransactions(): Promise<void> {
  const c = "payment_transactions";
  console.log(`\n📁 ${c}`);
  await createField(c, "method", {
    type: "string",
    schema: { is_nullable: true },
    meta: dropdown(choicesOf(METHODS), { note: "Null reads online (Stripe rows, old rows); the webhook leaves it null." }),
  });
  await createField(c, "reference", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_REFERENCE_LENGTH },
    meta: { interface: "input", width: "half", note: "Cheque or confirmation number, as written by the recorder." },
  });
  await createField(c, "received_on", {
    type: "date",
    schema: { is_nullable: true },
    meta: { interface: "datetime", width: "half", note: "Offline payments: the day it was received. Allocations are dated by it." },
  });
  await addRef(c, "deposit", "payment_deposits", "SET NULL", { note: "The deposit this payment went to the bank in." });
  await addUserRef(c, "recorded_by", null, "Who entered an offline payment (the app token is user_created).");
  const rows = await directusFetch("/items/payment_transactions?limit=1&meta=total_count&fields=id");
  console.log(`   payment_transactions has ${rows?.meta?.total_count ?? "?"} existing row(s); they keep method null (read as online). No row is rewritten by this script.`);
}

async function main(): Promise<void> {
  console.log(`🚀 Receivables${DRY_RUN ? " (dry run)" : ""}`);
  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);
  for (const collection of ["hoa_organizations", "payment_transactions"]) {
    await requireCollection(collection, "its setup script");
  }
  await createDeposits();
  await extendTransactions();
  console.log("\n🌱 Seeds: none.");
  console.log("🔐 Permissions: none. No policy reads or writes payment_deposits.");
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
