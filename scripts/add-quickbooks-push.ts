/**
 * Writing to QuickBooks (docs/spec-quickbooks-push.md §2).
 *
 *   quickbooks_outbox       one row per thing written to QuickBooks
 *   quickbooks_holds        what a person settles
 *   quickbooks_account_map  where things post
 *
 * And fields on existing collections:
 *
 *   payment_requests      origin
 *   payment_transactions  origin
 *   fund_transfers        origin, qbo_realm, qbo_id
 *   stripe_payouts        qbo_realm, qbo_id
 *   quickbooks_links      offline_recorder, push_from, push_state, active_key,
 *                         tracking; status gains confirming
 *
 * Additive only. The one data write is `active_key` on links that are not
 * frozen, so the one-company-one-community rule covers links made before it.
 * No permissions: every read and write is a route or the sync worker with the
 * app's token, so the new collections stay at permission level none.
 *
 * Run with: pnpm add:quickbooks-push            (dry run: nothing is written)
 *           pnpm add:quickbooks-push --apply
 * Then:     pnpm generate:types, pnpm snapshot:layout, and QUICKBOOKS_PUSH=1.
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token),
 *           create:quickbooks and create:funds already applied.
 * Idempotent: everything is created only when absent.
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
// Dry run unless --apply: a run without it writes nothing.
const DRY_RUN = !process.argv.includes("--apply");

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

const PUSH_KINDS = ["customer", "invoice", "invoice_update", "invoice_void", "payment", "money_back", "credit", "fee", "payout", "fund_transfer"] as const;
const OUTBOX_STATUSES = ["waiting", "sending", "unknown", "sent", "needs_person", "not_needed"] as const;
const HOLD_REASONS = ["possible_duplicate", "recorded_in_quickbooks", "billed_in_quickbooks", "changed_in_quickbooks", "deleted_in_quickbooks"] as const;
const HOLD_STATUSES = ["open", "settled"] as const;
const DECISIONS = ["same", "separate", "ignore", "restore"] as const;
const ROLES = ["item", "credit_item", "class", "location", "receivable", "clearing", "fee", "bank", "undeposited"] as const;
const ORIGINS = ["app", "quickbooks"] as const;
const RECORDERS = ["app", "bookkeeper"] as const;
const PUSH_STATES = ["off", "on", "paused"] as const;

// ── Prerequisites ───────────────────────────────────────────────────────────

const SCRIPT_FOR: Record<string, string> = {
  hoa_organizations: "its setup script",
  quickbooks_links: "create:quickbooks",
  stripe_payouts: "its setup script",
  fund_transfers: "create:funds",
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


const unique = (max: number, note: string, nullable = false) => ({
  type: "string",
  schema: { is_nullable: nullable, max_length: max, is_unique: true },
  meta: { interface: "input", width: "half", note },
});

const money = () => ({ type: "decimal", schema: { is_nullable: true, numeric_precision: 12, numeric_scale: 2 }, meta: { interface: "input", width: "half" } });
const day = (note?: string) => ({ type: "date", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", ...(note ? { note } : {}) } });
const uuid = (note: string) => ({ type: "uuid", schema: { is_nullable: false }, meta: { interface: "input", width: "half", required: true, note } });
const choice = (values: readonly string[]) => ({ type: "string", schema: { is_nullable: false }, meta: dropdown(choicesOf(values), { required: true }) });

/** Every new collection belongs to a community and a link, and goes with either. */
async function addOwners(c: string): Promise<void> {
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await addRef(c, "link", "quickbooks_links", "CASCADE", { required: true, template: "{{company_name}}" });
}

async function createOutbox(): Promise<void> {
  const c = "quickbooks_outbox";
  console.log(`\n📤 ${c}`);
  const ready = [await need("hoa_organizations"), await need("quickbooks_links")];
  if (ready.includes(false)) return console.log(`   ⏭️  skipped in this dry run: it links to ${[...missing].join(", ")}`);
  await createCollection(c, { collection: c, icon: "outbox", note: "One row per thing written to QuickBooks. Read and written only through /api/org/quickbooks and the sync worker.", display_template: "{{kind}} {{label}} ({{status}})", hidden: true });
  await addOwners(c);
  await createField(c, "kind", choice(PUSH_KINDS));
  await createField(c, "source_collection", required(40, "The collection of our row."));
  await createField(c, "source_id", uuid("Our row."));
  await createField(c, "dedupe_key", unique(160, "One write per key: a replay writes nothing twice."));
  await createField(c, "request_id", required(40, "First 40 hex of SHA-256 of dedupe_key; sent as requestid."));
  await createField(c, "payload_hash", required(64, "Of the planned record, to see a later change."));
  await createField(c, "amount", money());
  await createField(c, "day", day());
  await createField(c, "label", text(160, "For the screen."));
  await createField(c, "status", enumField(OUTBOX_STATUSES, { def: "waiting" }));
  await createField(c, "reason", text(40, "A code; words are made on read."));
  await createField(c, "attempts", integer(undefined, 0));
  await createField(c, "next_try", timestamp());
  await createField(c, "lease_until", timestamp("Of the row while sending."));
  await createField(c, "qbo_entity", text(40));
  await createField(c, "qbo_id", text(64));
  await createField(c, "sync_token", text(20));
  await createField(c, "sent_at", timestamp());
  await addDateCreated(c);
  await addDateUpdated(c);
}

async function createHolds(): Promise<void> {
  const c = "quickbooks_holds";
  console.log(`\n✋ ${c}`);
  const ready = [await need("hoa_organizations"), await need("quickbooks_links"), await need("payment_transactions"), await need("payment_requests")];
  if (ready.includes(false)) return console.log(`   ⏭️  skipped in this dry run: it links to ${[...missing].join(", ")}`);
  await createCollection(c, { collection: c, icon: "front_hand", note: "Something in QuickBooks a person has to settle.", display_template: "{{reason}} {{label}} ({{status}})", hidden: true });
  await addOwners(c);
  await createField(c, "hold_key", unique(160, "<realm>:<Entity>:<id>"));
  await createField(c, "reason", choice(HOLD_REASONS));
  await createField(c, "qbo_entity", text(40));
  await createField(c, "qbo_id", text(64));
  await createField(c, "qbo_customer_id", text(40));
  await createField(c, "label", text(160));
  await createField(c, "amount", money());
  await createField(c, "day", day());
  await addRef(c, "transaction", "payment_transactions", "SET NULL", { note: "The payment it may duplicate, or that was changed." });
  await addRef(c, "charge", "payment_requests", "SET NULL");
  await createField(c, "status", enumField(HOLD_STATUSES, { def: "open" }));
  await createField(c, "decision", enumField(DECISIONS, { nullable: true }));
  await addUserRef(c, "settled_by", null);
  await createField(c, "settled_at", timestamp());
  await addDateCreated(c);
}

async function createAccountMap(): Promise<void> {
  const c = "quickbooks_account_map";
  console.log(`\n🧭 ${c}`);
  const ready = [await need("hoa_organizations"), await need("quickbooks_links"), await need("finance_funds")];
  if (ready.includes(false)) return console.log(`   ⏭️  skipped in this dry run: it links to ${[...missing].join(", ")}`);
  await createCollection(c, { collection: c, icon: "account_balance", note: "Which QuickBooks item, class, location or account each thing posts to.", display_template: "{{role}} {{qbo_name}}", hidden: true });
  await addOwners(c);
  await createField(c, "map_key", unique(160, "<link>:<role>:<fund or any>:<type or any>"));
  await createField(c, "role", choice(ROLES));
  await addRef(c, "fund", "finance_funds", "SET NULL", { template: "{{name}}" });
  await createField(c, "request_type", text(40));
  await createField(c, "qbo_id", required(40));
  await createField(c, "qbo_name", text(120));
  await addDateCreated(c);
  await addDateUpdated(c);
}

const origin = () => enumField(ORIGINS, { nullable: true, note: "Who made the row. Null is from before the QuickBooks link." });

async function extendMoneyRows(): Promise<void> {
  for (const c of ["payment_requests", "payment_transactions", "fund_transfers"]) {
    console.log(`\n📁 ${c}`);
    if (!(await need(c))) continue;
    await createField(c, "origin", origin());
    if (c !== "fund_transfers") continue;
    await createField(c, "qbo_realm", text(32, "QuickBooks company id, once written."));
    await createField(c, "qbo_id", text(64, "QuickBooks entity id, once written."));
  }
  const c = "stripe_payouts";
  console.log(`\n📁 ${c}`);
  if (!(await need(c))) return;
  await createField(c, "qbo_realm", text(32, "QuickBooks company id, once written."));
  await createField(c, "qbo_id", text(64, "QuickBooks transfer id, once written."));
}

async function extendLinks(): Promise<void> {
  const c = "quickbooks_links";
  console.log(`\n🔗 ${c}`);
  if (!(await need(c))) return;
  await ensureChoices(c, "status", ["confirming"], "create:quickbooks");
  await createField(c, "offline_recorder", enumField(RECORDERS, { def: "app", note: "Who records Zelle, checks and cash." }));
  await createField(c, "push_from", day("Nothing of ours dated before it is written. Null: writing not started."));
  await createField(c, "push_state", enumField(PUSH_STATES, { def: "off" }));
  await createField(c, "active_key", unique(80, "<environment>:<realm>; null once frozen; demo:<org> for the sample.", true));
  await createField(c, "tracking", json("{ classes, locations }, from the company's preferences."));
}

/** Links made before `active_key` existed. */
async function fillActiveKeys(): Promise<void> {
  console.log("\n🔑 quickbooks_links.active_key");
  if (!(await exists("/collections/quickbooks_links"))) return console.log("   ⏭️  no links yet");
  const applied = await exists("/fields/quickbooks_links/active_key");
  const fields = ["id", "organization", "environment", "realm_id", ...(applied ? ["active_key"] : [])];
  const res = await directusFetch(`/items/quickbooks_links?filter[status][_neq]=frozen&fields=${fields.join(",")}&sort=date_created&limit=-1`);
  const taken = new Set<string>((res?.data ?? []).map((r: any) => r.active_key).filter(Boolean));
  let filled = 0;
  for (const link of res?.data ?? []) {
    if (link.active_key) continue;
    const key = link.environment === "demo" ? `demo:${link.organization}` : `${link.environment}:${link.realm_id}`;
    if (taken.has(key)) {
      console.log(`   ⚠️  link ${link.id}: another live link already holds ${key}; left empty`);
      continue;
    }
    taken.add(key);
    filled++;
    if (DRY_RUN) would(`set active_key on link ${link.id}`);
    else await directusFetch(`/items/quickbooks_links/${link.id}`, { method: "PATCH", body: JSON.stringify({ active_key: key }) });
  }
  if (!filled) console.log("   ⏭️  nothing to fill");
}

async function main(): Promise<void> {
  console.log(`🚀 add-quickbooks-push${DRY_RUN ? " (dry run — pass --apply to write)" : ""}`);
  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);
  await createOutbox();
  await createHolds();
  await createAccountMap();
  await extendMoneyRows();
  await extendLinks();
  await fillActiveKeys();
  console.log("\n🔐 Permissions: none. No policy reads or writes the new collections.");
  if (missing.size) console.log(`\n⚠️  Prerequisites missing: ${[...missing].join(", ")}. Run ${[...new Set([...missing].map((m) => SCRIPT_FOR[m] ?? "its setup script"))].join(" and ")} first, then rerun this.`);
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm generate:types, pnpm snapshot:layout.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
