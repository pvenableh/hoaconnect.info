/**
 * QuickBooks Online (docs/spec-quickbooks.md §2, "Records").
 *
 *   quickbooks_links         the connection's QuickBooks side and its sync cursor
 *   quickbooks_customer_map  QuickBooks customer -> unit and member
 *   quickbooks_fund_map      QuickBooks class or item -> fund
 *   quickbooks_sync_runs     append-only log of sync passes
 *
 * And fields on existing collections:
 *
 *   hoa_connections       category gains accounting, provider gains quickbooks
 *   payment_requests      source gains quickbooks, new qbo_realm and qbo_id
 *   payment_transactions  method gains credit_memo (needs create:receivables), new qbo_realm and qbo_id
 *
 * Additive only: nothing is dropped, renamed or rewritten. No permissions: no
 * Directus policy reads or writes the new collections; every read and write is
 * a route or the sync worker with the app's token, so they stay at permission
 * level none. No seeds (the sample company is the demo adapter's, in code).
 *
 * Run with: pnpm create:quickbooks   (add --dry-run to report only)
 * Then:     pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_organizations,
 *           hoa_connections (create:connections), hoa_units, hoa_members,
 *           finance_funds (create:funds), payment_requests, payment_transactions.
 *           In a dry run a missing prerequisite is reported ("needs
 *           create:receivables first") and the steps that depend on it are
 *           skipped; a real run stops.
 * Also reported, never changed here: payment_requests.dedupe_key
 * (create:funds-dedupe) and payment_transactions.method / received_on
 * (create:receivables) are what the mirror writes lean on.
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

const bool = (def: boolean, note?: string) => ({
  type: "boolean",
  schema: { is_nullable: false, default_value: def },
  meta: { interface: "boolean", width: "half", ...(note ? { note } : {}) },
});

const SYNC_MODES = ["quickbooks_leads", "app_leads"] as const;
const LINK_STATUSES = ["backfilling", "live", "failing", "frozen"] as const;
const ENVIRONMENTS = ["sandbox", "production", "demo"] as const;
const MATCH_STATUSES = ["unmatched", "suggested", "confirmed", "ignored"] as const;
const FUND_MAP_KINDS = ["class", "item"] as const;
const REQUEST_TYPES = ["monthly_dues", "assessment", "late_fee", "other"] as const;
const RUN_TRIGGERS = ["connect", "cron", "webhook", "manual", "transition"] as const;
const RUN_OUTCOMES = ["ok", "partial", "rate_limited", "failed"] as const;

// ── Prerequisites ───────────────────────────────────────────────────────────

const SCRIPT_FOR: Record<string, string> = {
  hoa_organizations: "its setup script",
  hoa_connections: "create:connections",
  hoa_units: "its setup script",
  hoa_members: "its setup script",
  finance_funds: "create:funds",
  payment_requests: "its setup script",
  payment_transactions: "its setup script",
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
async function ensureChoices(collection: string, field: string, values: readonly string[], script: string): Promise<void> {
  let current: any;
  try {
    current = await directusFetch(`/fields/${collection}/${field}`);
  } catch {
    if (!DRY_RUN) throw new Error(`${collection}.${field} does not exist. Run ${script} first.`);
    SCRIPT_FOR[`${collection}.${field}`] = script;
    missing.add(`${collection}.${field}`);
    console.log(`   ⚠️  needs ${script} first: ${collection}.${field} does not exist yet`);
    return;
  }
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

/** Reports (never changes) whether a field a later step leans on is in place. */
async function note(collection: string, field: string, what: string): Promise<void> {
  const ok = await exists(`/fields/${collection}/${field}`);
  console.log(ok ? `   ✔️  ${collection}.${field} is applied` : `   ⚠️  ${collection}.${field} is not applied yet (${what})`);
}

const text = (max: number, note?: string, extra: Record<string, any> = {}) => ({
  type: "string",
  schema: { is_nullable: true, max_length: max, ...(extra.schema ?? {}) },
  meta: { interface: "input", width: "half", ...(note ? { note } : {}) },
});

const required = (max: number, note?: string) => ({
  ...text(max, note),
  schema: { is_nullable: false, max_length: max },
  meta: { interface: "input", width: "half", required: true, ...(note ? { note } : {}) },
});

const timestamp = (note?: string) => ({
  type: "timestamp",
  schema: { is_nullable: true },
  meta: { interface: "datetime", readonly: true, width: "half", ...(note ? { note } : {}) },
});

const json = (note: string) => ({ type: "json", schema: { is_nullable: true }, meta: { interface: "input-code", options: { language: "json" }, width: "full", note } });
const integer = (note?: string, def?: number) => ({
  type: "integer",
  schema: { is_nullable: def === undefined, ...(def === undefined ? {} : { default_value: def }) },
  meta: { interface: "input", width: "half", ...(note ? { note } : {}) },
});

const enumField = (values: readonly string[], opts: { def?: string; nullable?: boolean; note?: string } = {}) => ({
  type: "string",
  schema: { is_nullable: opts.nullable ?? opts.def === undefined, ...(opts.def ? { default_value: opts.def } : {}) },
  meta: dropdown(choicesOf(values), opts.note ? { note: opts.note } : {}),
});

// ── hoa_connections ─────────────────────────────────────────────────────────

async function extendConnections(): Promise<void> {
  const c = "hoa_connections";
  console.log(`\n🔌 ${c}`);
  if (!(await need(c))) return;
  await ensureChoices(c, "category", ["accounting"], "create:connections");
  await ensureChoices(c, "provider", ["quickbooks"], "create:connections");
}

// ── quickbooks_links ────────────────────────────────────────────────────────

async function createLinks(): Promise<void> {
  const c = "quickbooks_links";
  console.log(`\n🔗 ${c}`);
  if (!(await need("hoa_organizations")) || !(await need("hoa_connections"))) return;
  await createCollection(c, {
    collection: c,
    icon: "link",
    note: "A community's QuickBooks company and its sync cursor. Outlives the connection row. Read and written only through /api/org/quickbooks and the sync worker.",
    display_template: "{{company_name}} ({{status}})",
    hidden: true,
  });
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await addRef(c, "connection", "hoa_connections", "SET NULL", { note: "Null once disconnected or swept.", template: "{{label}}" });
  await createField(c, "realm_id", required(32, "QuickBooks company id."));
  await createField(c, "company_name", required(120, "From CompanyInfo."));
  await createField(c, "environment", { type: "string", schema: { is_nullable: false }, meta: dropdown(choicesOf(ENVIRONMENTS), { required: true }) });
  await createField(c, "mode", {
    type: "string",
    schema: { is_nullable: false, default_value: "quickbooks_leads" },
    meta: dropdown(choicesOf(SYNC_MODES), { note: "app_leads is refused until it is built." }),
  });
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "backfilling" },
    meta: dropdown(choicesOf(LINK_STATUSES), { note: "Frozen: disconnected or replaced; rows kept. One link not frozen per organization (route-checked)." }),
  });
  await createField(c, "cutover_date", { type: "date", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note: "Company change: nothing dated before it is imported." } });
  await createField(c, "backfill_cursor", json("{ entity, startPosition }; null when the backfill is done."));
  await createField(c, "cdc_since", timestamp("Next change-data-capture start."));
  await createField(c, "dirty_since", timestamp("Set by the webhook, cleared by a pass."));
  await createField(c, "lease_until", timestamp("One writer per realm."));
  await createField(c, "lease_owner", text(40));
  await addUserRef(c, "connected_by", null, "Set in a second write: the app token is the author of a create.");
  await createField(c, "connected_at", timestamp());
  await addUserRef(c, "disconnected_by", null);
  await createField(c, "disconnected_at", timestamp());
  await createField(c, "last_run_at", timestamp());
  await createField(c, "last_error", text(300, "Our sentence, never Intuit's body."));
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── quickbooks_customer_map ─────────────────────────────────────────────────

async function createCustomerMap(): Promise<void> {
  const c = "quickbooks_customer_map";
  console.log(`\n👥 ${c}`);
  const ready = [await need("hoa_organizations"), await need("hoa_units"), await need("hoa_members")];
  if (ready.includes(false)) return console.log(`   ⏭️  skipped in this dry run: it links to ${[...missing].join(", ")}`);
  await createCollection(c, {
    collection: c,
    icon: "people",
    note: "A QuickBooks customer and the unit and member it bills. One row per customer, made on backfill. Unique per (link, qbo_customer_id), route-checked.",
    display_template: "{{display_name}} ({{status}})",
    hidden: true,
  });
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await addRef(c, "link", "quickbooks_links", "CASCADE", { required: true, template: "{{company_name}}" });
  await createField(c, "qbo_customer_id", required(40));
  await createField(c, "display_name", text(120));
  await createField(c, "address", text(200, "Snapshot for matching, so matching never calls Intuit."));
  await addRef(c, "unit", "hoa_units", "SET NULL", { template: "{{unit_number}}" });
  await addRef(c, "member", "hoa_members", "SET NULL", { note: "The member billed.", template: "{{id}}" });
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "unmatched" },
    meta: dropdown(choicesOf(MATCH_STATUSES)),
  });
  await createField(c, "score", integer("Match score, 0 to 100."));
  await addUserRef(c, "confirmed_by", null);
  await createField(c, "confirmed_at", timestamp());
  await createField(c, "needs_backfill", bool(false, "Set on confirm: the next pass mirrors this customer's held invoices."));
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── quickbooks_fund_map ─────────────────────────────────────────────────────

async function createFundMap(): Promise<void> {
  const c = "quickbooks_fund_map";
  console.log(`\n🗂️  ${c}`);
  const ready = [await need("hoa_organizations"), await need("finance_funds")];
  if (ready.includes(false)) return console.log(`   ⏭️  skipped in this dry run: it links to ${[...missing].join(", ")}`);
  await createCollection(c, {
    collection: c,
    icon: "account_tree",
    note: "A QuickBooks class or item and the fund it maps to. A class on the line wins over its item.",
    display_template: "{{qbo_kind}} {{qbo_name}}",
    hidden: true,
  });
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await addRef(c, "link", "quickbooks_links", "CASCADE", { required: true, template: "{{company_name}}" });
  await createField(c, "qbo_kind", { type: "string", schema: { is_nullable: false }, meta: dropdown(choicesOf(FUND_MAP_KINDS), { required: true }) });
  await createField(c, "qbo_id", required(40));
  await createField(c, "qbo_name", text(120));
  await addRef(c, "fund", "finance_funds", "RESTRICT", { note: "Null reads as Operating.", template: "{{name}}" });
  await createField(c, "request_type", enumField(REQUEST_TYPES, { nullable: true, note: "Items only. Null reads as other." }));
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── quickbooks_sync_runs ────────────────────────────────────────────────────

async function createSyncRuns(): Promise<void> {
  const c = "quickbooks_sync_runs";
  console.log(`\n📜 ${c}`);
  if (!(await need("hoa_organizations"))) return;
  await createCollection(c, {
    collection: c,
    icon: "history",
    note: "Append-only log of sync passes. Kept one year; the connections sweep deletes older rows.",
    display_template: "{{started_at}} {{trigger}} {{outcome}}",
    hidden: true,
  });
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await addRef(c, "link", "quickbooks_links", "SET NULL", { template: "{{company_name}}" });
  await createField(c, "trigger", { type: "string", schema: { is_nullable: false }, meta: dropdown(choicesOf(RUN_TRIGGERS), { required: true }) });
  await createField(c, "started_at", { ...timestamp(), meta: { ...timestamp().meta, required: true }, schema: { is_nullable: false } });
  await createField(c, "finished_at", timestamp());
  await createField(c, "outcome", enumField(RUN_OUTCOMES, { nullable: true }));
  await createField(c, "calls", integer("Intuit calls made.", 0));
  await createField(c, "counts", json("{ created, updated, voided, held, unmapped }"));
  await createField(c, "error", text(300, "Our sentence, never Intuit's body."));
  await addDateCreated(c);
}

// ── Fields on existing collections ──────────────────────────────────────────

async function extendRequests(): Promise<void> {
  const c = "payment_requests";
  console.log(`\n📁 ${c}`);
  if (!(await need(c))) return;
  await ensureChoices(c, "source", ["quickbooks"], "create:billing-engine");
  await createField(c, "qbo_realm", text(32, "QuickBooks company id, on mirrored charges."));
  await createField(c, "qbo_id", text(64, "QuickBooks invoice id. The mirror keys on (qbo_realm, qbo_id); source_id stays a uuid."));
  await note(c, "dedupe_key", "create:funds-dedupe, needed before the mirror writes go live");
}

async function extendTransactions(): Promise<void> {
  const c = "payment_transactions";
  console.log(`\n📁 ${c}`);
  if (!(await need(c))) return;
  await ensureChoices(c, "method", ["credit_memo"], "create:receivables");
  await createField(c, "qbo_realm", text(32, "QuickBooks company id, on mirrored payments."));
  await createField(c, "qbo_id", text(64, "QuickBooks entity id (Payment or CreditMemo). The mirror keys on (qbo_realm, qbo_id); stripe_payment_intent_id = qbo_<realm>_<Entity>_<id> stays the replay key."));
  await note(c, "received_on", "create:receivables, needed before the mirror writes go live");
}

async function main(): Promise<void> {
  console.log(`🚀 QuickBooks${DRY_RUN ? " (dry run)" : ""}`);
  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);
  await extendConnections();
  await createLinks();
  await createCustomerMap();
  await createFundMap();
  await createSyncRuns();
  await extendRequests();
  await extendTransactions();
  console.log("\n🌱 Seeds: none. The sample company is the demo adapter's, in code.");
  console.log("🔐 Permissions: none. No policy reads or writes the quickbooks_* collections.");
  if (missing.size) console.log(`\n⚠️  Prerequisites missing: ${[...missing].join(", ")}. Run ${[...new Set([...missing].map((m) => SCRIPT_FOR[m] ?? "its setup script"))].join(" and ")} first, then rerun this.`);
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
