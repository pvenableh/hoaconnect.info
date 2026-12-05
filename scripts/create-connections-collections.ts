/**
 * Connections (docs/spec-connections.md, "The records"): a community's links
 * to the door-access or camera system it already pays for, and the audit of
 * every view.
 *
 *   hoa_connections       one per community and provider: category, provider,
 *                         label, status, the credentials SEALED (AES-256-GCM,
 *                         core/server/utils/connection-secrets.ts) with the
 *                         key version that sealed them, a hint (last four
 *                         characters), non-secret settings, last ok / error
 *   hoa_connection_views  append-only: who opened what (event list, entry
 *                         photo, people, doors, cameras, snapshot, live view)
 *                         and when. Kept two years (Decided 4).
 *
 * The data itself (events, photos, snapshots) is passed through and never
 * stored.
 *
 * No permissions here: no Directus policy reads or writes either collection.
 * Every read and write is a route under /api/org with the app's token, so both
 * stay at permission level none, and `secret` is read only on the adapter call
 * path. App-token creates are authored as the token's user, so the create
 * route sets user_created in a second write.
 *
 * "Unique per community and provider" is the create route's check: Directus
 * cannot declare a two-column unique constraint through its fields API.
 *
 * Run with: pnpm create:connections   (add --dry-run to report only)
 * Then:     pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_organizations.
 * Idempotent: everything is created only when absent.
 */
import {
  CONNECTION_CATEGORIES,
  CONNECTION_PROVIDERS,
  CONNECTION_STATUSES,
  CONNECTION_VIEW_KINDS,
  DEFAULT_CONNECTION_STATUS,
  MAX_CONNECTION_LABEL_LENGTH,
  MAX_LAST_ERROR_LENGTH,
  MAX_SECRET_HINT_LENGTH,
  MAX_VIEW_SUBJECT_LENGTH,
} from "../core/shared/connections/records";
import { directusExists } from "./lib/directus-exists";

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

/**
 * Absent only when Directus says so (403/404). A 503 "Under pressure", a 5xx
 * or a network error is retried with backoff, then stops the run, never read
 * as "absent" (scripts/lib/directus-exists.ts).
 */
const exists = (endpoint: string): Promise<boolean> =>
  directusExists(endpoint, {
    baseUrl: DIRECTUS_URL!,
    token: DIRECTUS_STATIC_TOKEN!,
    onRetry: ({ endpoint: e, reason, waitMs }) => console.log(`   ⏳ ${e}: ${reason}, retrying in ${waitMs / 1000}s`),
  });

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

async function addOrgField(collection: string, note?: string): Promise<void> {
  await createField(collection, "organization", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { interface: "select-dropdown-m2o", required: true, width: "half", display: "related-values", display_options: { template: "{{name}}" }, ...(note ? { note } : {}) },
  });
  await createRelation({ collection, field: "organization", related_collection: "hoa_organizations", meta: { sort_field: null }, schema: { on_delete: "CASCADE" } });
}

async function addDateCreated(collection: string): Promise<void> {
  await createField(collection, "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, hidden: true } });
}

async function addDateUpdated(collection: string): Promise<void> {
  await createField(collection, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });
}

// ── hoa_connections ─────────────────────────────────────────────────────────

async function createConnections(): Promise<void> {
  const c = "hoa_connections";
  console.log(`\n🔌 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "cable",
    note: "A community's link to its door-access or camera system. Credentials are sealed; read and written only through /api/org/connections.",
    display_template: "{{label}}",
    hidden: true,
  });
  await addOrgField(c);
  await createField(c, "category", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(choicesOf(CONNECTION_CATEGORIES), { required: true, note: "What the Building access page reads it as. One monthly add-on per category." }),
  });
  await createField(c, "provider", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(choicesOf(CONNECTION_PROVIDERS), { required: true, note: "The adapter (core/server/connections/). One per community and provider (checked by the route)." }),
  });
  await createField(c, "label", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_CONNECTION_LABEL_LENGTH },
    meta: { interface: "input", required: true, width: "half", note: `"Front entrance", shown to admins. At most ${MAX_CONNECTION_LABEL_LENGTH} characters.` },
  });
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: DEFAULT_CONNECTION_STATUS },
    meta: dropdown(choicesOf(CONNECTION_STATUSES), { required: true, note: "Failing: a read failed for an auth reason; an admin replaces the credentials. Paused: by an admin or because the add-on was turned off." }),
  });
  await createField(c, "secret", {
    type: "text",
    schema: { is_nullable: false },
    meta: { interface: "input-multiline", required: true, hidden: true, readonly: true, width: "full", note: "The credentials, sealed (AES-256-GCM). Never read by a route that answers a browser, never exported." },
  });
  await createField(c, "secret_hint", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_SECRET_HINT_LENGTH },
    meta: { interface: "input", readonly: true, width: "half", note: "The token's last four characters, so an admin can tell which one is saved." },
  });
  await createField(c, "key_version", {
    type: "integer",
    schema: { is_nullable: false },
    meta: { interface: "input", required: true, readonly: true, hidden: true, width: "half", note: "Which encryption key sealed the secret: its fingerprint, for finding rows a key rotation must reseal." },
  });
  await createField(c, "settings", {
    type: "json",
    schema: { is_nullable: true },
    meta: { interface: "input-code", options: { language: "json" }, special: ["cast-json"], width: "full", note: "Non-secret choices: which doors or cameras to show, a site id." },
  });
  await createField(c, "last_ok_at", {
    type: "timestamp",
    schema: { is_nullable: true },
    meta: { interface: "datetime", readonly: true, width: "half", note: "The last read or test that worked." },
  });
  await createField(c, "last_error", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_LAST_ERROR_LENGTH },
    meta: { interface: "input", readonly: true, width: "half", note: "The last failure, in our words (never the provider's response body)." },
  });
  // App-token creates are authored as the token's user: the create route sets the author in a second write.
  await createField(c, "user_created", { type: "uuid", meta: { special: ["user-created"], interface: "select-dropdown-m2o", display: "user", readonly: true, hidden: true } });
  await createRelation({ collection: c, field: "user_created", related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
  await addDateCreated(c);
  await createField(c, "user_updated", { type: "uuid", meta: { special: ["user-updated"], interface: "select-dropdown-m2o", display: "user", readonly: true, hidden: true } });
  await createRelation({ collection: c, field: "user_updated", related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
  await addDateUpdated(c);
}

// ── hoa_connection_views ────────────────────────────────────────────────────

async function createConnectionViews(): Promise<void> {
  const c = "hoa_connection_views";
  console.log(`\n👁️  ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "visibility",
    note: "Append-only audit: one row per request that returned door or camera data, written before the answer. Kept two years.",
    display_template: "{{kind}}",
    sort_field: null,
    hidden: true,
  });
  await addOrgField(c);
  await createField(c, "connection", {
    type: "uuid",
    schema: { is_nullable: true },
    meta: { interface: "select-dropdown-m2o", width: "half", display: "related-values", display_options: { template: "{{label}}" }, note: "Null once the connection is deleted; the row stays." },
  });
  await createRelation({ collection: c, field: "connection", related_collection: "hoa_connections", meta: { sort_field: null }, schema: { on_delete: "SET NULL" } });
  await createField(c, "user", {
    type: "uuid",
    schema: { is_nullable: true },
    meta: { interface: "select-dropdown-m2o", width: "half", display: "user", note: "Who looked." },
  });
  await createRelation({ collection: c, field: "user", related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
  await createField(c, "kind", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(choicesOf(CONNECTION_VIEW_KINDS), { required: true, note: "What they opened." }),
  });
  await createField(c, "subject", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_VIEW_SUBJECT_LENGTH },
    meta: { interface: "input", width: "half", note: "The provider's event or camera id, when one item was opened." },
  });
  await addDateCreated(c);
}

async function main(): Promise<void> {
  console.log(`🚀 Connections${DRY_RUN ? " (dry run)" : ""}`);
  await requireCollection("hoa_organizations", "the organizations setup");
  await createConnections();
  await createConnectionViews();
  console.log("\n🔐 Permissions: none. No policy reads or writes hoa_connections or hoa_connection_views.");
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
