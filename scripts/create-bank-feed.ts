/**
 * Bank feed (docs/spec-bank-accounts.md §2, "Records").
 *
 *   bank_accounts       one row per bank account an Item exposes, mapped to a fund
 *   bank_transactions   one row per feed transaction, with at most one match
 *
 * And fields on existing collections:
 *
 *   hoa_connections   category gains bank_feed, provider gains plaid, plus
 *                     external_id, institution, sync_cursor, last_synced_at
 *   payment_deposits  bank_account                      (needs create:receivables)
 *   fund_transfers    source, from_account, to_account  (needs create:funds)
 *
 * Additive only: nothing is dropped, renamed or rewritten. No permissions: no
 * Directus policy reads or writes the new collections; every read and write is
 * a route under /api/org with the app's token, so they stay at permission
 * level none. No seeds (the demo seed is core/shared/demo/bank.ts).
 *
 * Run with: pnpm create:bank   (add --dry-run to report only)
 * Then:     pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_organizations,
 *           hoa_connections, finance_funds, payment_deposits (create:receivables),
 *           fund_transfers and payment_expenses (create:funds). In a dry run a
 *           missing prerequisite is reported ("needs create:receivables first")
 *           and the steps that depend on it are skipped; a real run stops.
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

const CONNECTION_CATEGORIES = ["access_control", "cameras", "bank_feed"] as const;
const CONNECTION_PROVIDERS = ["swiftlane", "verkada", "plaid", "demo"] as const;
const ACCOUNT_STATUSES = ["active", "hidden", "disconnected"] as const;
const MATCH_KINDS = ["none", "deposit", "transfer", "expense", "ignored"] as const;
const TRANSFER_SOURCES = ["manual", "bank_pair"] as const;
const MAX_ID_LENGTH = 80;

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

// ── Prerequisites ───────────────────────────────────────────────────────────

const SCRIPT_FOR: Record<string, string> = {
  hoa_organizations: "its setup script",
  hoa_connections: "create:connections",
  finance_funds: "create:funds",
  fund_transfers: "create:funds",
  payment_expenses: "create:funds",
  payment_deposits: "create:receivables",
};

const missing = new Set<string>();

/** True when the collection exists. A real run stops if it does not; a dry run reports it and carries on. */
async function need(collection: string): Promise<boolean> {
  if (plannedCollections.has(collection) || (await exists(`/collections/${collection}`))) return true;
  const script = SCRIPT_FOR[collection] ?? "its setup script";
  if (!DRY_RUN) throw new Error(`${collection} does not exist. Run ${script} first.`);
  missing.add(collection);
  console.log(`   ⚠️  needs ${script} first: ${collection} does not exist yet`);
  return false;
}

/** Adds any of `values` the dropdown does not offer yet. Never removes a choice. */
async function ensureChoices(collection: string, field: string, values: readonly string[]): Promise<void> {
  const current = await directusFetch(`/fields/${collection}/${field}`);
  const choices: { text: string; value: string }[] = current?.data?.meta?.options?.choices ?? [];
  const absent = values.filter((v) => !choices.some((c) => c.value === v));
  if (!absent.length) {
    console.log(`   ⏭️  ${collection}.${field} already offers ${values.join(", ")}, skipping`);
    return;
  }
  if (DRY_RUN) return would(`add choice(s) ${absent.join(", ")} to ${collection}.${field}`);
  await directusFetch(`/fields/${collection}/${field}`, {
    method: "PATCH",
    body: JSON.stringify({ meta: { options: { ...(current?.data?.meta?.options ?? {}), choices: [...choices, ...absent.map((v) => ({ text: words(v), value: v }))] } } }),
  });
  console.log(`   ✅ Added choice(s) ${absent.join(", ")} to ${collection}.${field}`);
}

const text = (max: number, note?: string, extra: Record<string, any> = {}) => ({
  type: "string",
  schema: { is_nullable: true, max_length: max, ...(extra.schema ?? {}) },
  meta: { interface: "input", width: "half", ...(note ? { note } : {}) },
});

const bool = (def: boolean, note?: string) => ({
  type: "boolean",
  schema: { is_nullable: false, default_value: def },
  meta: { interface: "boolean", width: "half", ...(note ? { note } : {}) },
});

// ── hoa_connections ─────────────────────────────────────────────────────────

async function extendConnections(): Promise<void> {
  const c = "hoa_connections";
  console.log(`\n🔌 ${c}`);
  if (!(await need(c))) return;
  await ensureChoices(c, "category", CONNECTION_CATEGORIES);
  await ensureChoices(c, "provider", CONNECTION_PROVIDERS);
  await createField(c, "external_id", text(MAX_ID_LENGTH, "Plaid item_id, for the webhook later."));
  await createField(c, "institution", text(120, "Plaid institution_id, for duplicate checks."));
  await createField(c, "sync_cursor", { type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", hidden: true, readonly: true, note: "Plaid transactions sync cursor. Never exported." } });
  await createField(c, "last_synced_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", readonly: true, width: "half" } });
}

// ── bank_accounts ───────────────────────────────────────────────────────────

async function createAccounts(): Promise<void> {
  const c = "bank_accounts";
  console.log(`\n🏦 ${c}`);
  if (!(await need("hoa_organizations")) || !(await need("hoa_connections")) || !(await need("finance_funds"))) return;
  await createCollection(c, {
    collection: c,
    icon: "account_balance",
    note: "A bank account a connected bank exposes, mapped to a fund. Read and written only through /api/org/bank.",
    display_template: "{{name}} {{mask}}",
    hidden: true,
  });
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await addRef(c, "connection", "hoa_connections", "SET NULL", { note: "Null after a disconnect; history stays.", template: "{{label}}" });
  await createField(c, "external_id", {
    ...text(MAX_ID_LENGTH, "Plaid account_id (demo: demo-acct-1). Unique."),
    meta: { ...text(MAX_ID_LENGTH, "Plaid account_id (demo: demo-acct-1). Unique.").meta, required: true },
    schema: { is_nullable: false, max_length: MAX_ID_LENGTH, is_unique: true },
  });
  await createField(c, "name", text(120));
  await createField(c, "mask", text(4, "Last four digits."));
  await createField(c, "subtype", text(40, "checking, savings, ..."));
  await addRef(c, "fund", "finance_funds", "SET NULL", { note: "The fund this account holds. Null reads as Operating.", template: "{{name}}" });
  await createField(c, "owner_visible", bool(false, "Owners see this account's balance. Defaults on for Operating-mapped accounts (set by the route)."));
  await createField(c, "receives_payments", bool(false, "At most one per organization (checked by the route): where Stripe payouts and unassigned deposits land."));
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "active" },
    meta: dropdown(choicesOf(ACCOUNT_STATUSES), { note: "Hidden: left out of the feed and the holdings, e.g. a card account." }),
  });
  await createField(c, "balance_current", money("From the last sync."));
  await createField(c, "balance_available", money("From the last sync."));
  await createField(c, "balance_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", readonly: true, width: "half" } });
  await createField(c, "sort", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", hidden: true } });
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── bank_transactions ───────────────────────────────────────────────────────

async function createTransactions(): Promise<void> {
  const c = "bank_transactions";
  console.log(`\n💳 ${c}`);
  const ready = [await need("hoa_organizations"), await need("payment_deposits"), await need("fund_transfers"), await need("payment_expenses")];
  if (ready.includes(false)) {
    console.log(`   ⏭️  skipped in this dry run: it links to ${[...missing].join(", ")}`);
    return;
  }
  await createCollection(c, {
    collection: c,
    icon: "receipt_long",
    note: "One row per bank feed transaction. Plaid's sign is flipped: positive is money in. Read and written only through /api/org/bank.",
    display_template: "{{date}} {{name}} {{amount}}",
    hidden: true,
  });
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await addRef(c, "account", "bank_accounts", "CASCADE", { required: true, template: "{{name}}" });
  await createField(c, "external_id", {
    ...text(MAX_ID_LENGTH, "Plaid transaction_id: the replay key. Unique."),
    meta: { ...text(MAX_ID_LENGTH, "Plaid transaction_id: the replay key. Unique.").meta, required: true },
    schema: { is_nullable: false, max_length: MAX_ID_LENGTH, is_unique: true },
  });
  await createField(c, "pending_external_id", text(MAX_ID_LENGTH, "The pending row a posted one replaces."));
  await createField(c, "date", { type: "date", schema: { is_nullable: false }, meta: { interface: "datetime", required: true, width: "half" } });
  await createField(c, "amount", { ...money("Positive is money in."), meta: { ...money("Positive is money in.").meta, required: true }, schema: { is_nullable: false, numeric_precision: 12, numeric_scale: 2 } });
  await createField(c, "name", text(200, "Plaid's name for it."));
  await createField(c, "merchant", text(120));
  await createField(c, "category_hint", text(80, "Plaid personal_finance_category.primary."));
  await createField(c, "pending", bool(false));
  await createField(c, "removed_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", readonly: true, width: "half", note: "Plaid removed it: marked, never deleted; any match it had is dropped." } });
  await createField(c, "match_kind", {
    type: "string",
    schema: { is_nullable: false, default_value: "none" },
    meta: dropdown(choicesOf(MATCH_KINDS)),
  });
  await addRef(c, "deposit", "payment_deposits", "SET NULL");
  await addRef(c, "transfer", "fund_transfers", "SET NULL");
  await addRef(c, "expense", "payment_expenses", "SET NULL");
  await addRef(c, "pair", c, "SET NULL", { note: "The other side of a transfer." });
  await addUserRef(c, "matched_by", null);
  await createField(c, "matched_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", readonly: true, width: "half" } });
  await createField(c, "note", { type: "text", schema: { is_nullable: true, max_length: 500 }, meta: { interface: "input-multiline", width: "full", note: "At most 500 characters (route-checked)." } });
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── Fields on existing collections ──────────────────────────────────────────

async function extendDeposits(): Promise<void> {
  const c = "payment_deposits";
  console.log(`\n📁 ${c}`);
  if (!(await need(c))) return;
  await addRef(c, "bank_account", "bank_accounts", "SET NULL", { note: "The bank account this deposit was found on.", template: "{{name}}" });
}

async function extendTransfers(): Promise<void> {
  const c = "fund_transfers";
  console.log(`\n📁 ${c}`);
  if (!(await need(c))) return;
  await createField(c, "source", {
    type: "string",
    schema: { is_nullable: false, default_value: "manual" },
    meta: dropdown(choicesOf(TRANSFER_SOURCES), { note: "bank_pair: proposed from a pair of bank feed rows." }),
  });
  await addRef(c, "from_account", "bank_accounts", "SET NULL", { template: "{{name}}" });
  await addRef(c, "to_account", "bank_accounts", "SET NULL", { template: "{{name}}" });
}

async function main(): Promise<void> {
  console.log(`🚀 Bank feed${DRY_RUN ? " (dry run)" : ""}`);
  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);
  await extendConnections();
  await createAccounts();
  await createTransactions();
  await extendDeposits();
  await extendTransfers();
  console.log("\n🌱 Seeds: none.");
  console.log("🔐 Permissions: none. No policy reads or writes bank_accounts or bank_transactions.");
  if (missing.size) console.log(`\n⚠️  Prerequisites missing: ${[...missing].join(", ")}. Run ${[...new Set([...missing].map((m) => SCRIPT_FOR[m] ?? "its setup script"))].join(" and ")} first, then rerun this.`);
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
