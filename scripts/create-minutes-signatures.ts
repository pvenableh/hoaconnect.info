/**
 * Creates hoa_minutes_signatures: who signed a meeting's approved minutes, with a
 * typed name (docs/plan-meeting-papers.md, "Signing the minutes"). One row per
 * signature, kept for good: a withdrawn signature stays as a record.
 *
 *   signed_record   exactly what was signed (the blocks and the meeting facts the
 *                   PDF prints), so a withdrawn signature still says what it covered
 *   content_hash    of signed_record; a difference means the signature no longer holds
 *   active_key      the paper's id while the signature stands, null once withdrawn.
 *                   Unique, and nulls do not collide: one standing signature per
 *                   set of minutes, even when two people sign at once.
 *   signed_name, signed_title   text, so they outlive the member and their board seat
 *
 * Run with: pnpm create:minutes-signatures   (add --dry-run to report only; read-only)
 * Then:     pnpm snapshot:layout. core/types/directus.ts is hand-written for this collection.
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 * Idempotent: everything is created only when absent.
 *
 * Permissions: none for any role. Every read and write is a server route with the app's token.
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
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, ...options.headers },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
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
      fields: [{ field: "id", type: "uuid", meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] }, schema: { is_primary_key: true, has_auto_increment: false } }],
    }),
  });
  console.log(`   ✅ Created collection: ${collection}`);
}

async function createField(collection: string, field: string, config: Record<string, any>): Promise<void> {
  if (!plannedCollections.has(collection) && (await exists(`/fields/${collection}/${field}`))) {
    console.log(`   ⏭️  ${collection}.${field} already exists, skipping`);
    return;
  }
  if (DRY_RUN) return would(`create field ${collection}.${field} (${config.type}${config.schema?.is_unique ? ", unique" : ""})`);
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

async function m2o(collection: string, field: string, related: string, opts: { required?: boolean; onDelete: "CASCADE" | "SET NULL"; template: string; note?: string }): Promise<void> {
  await createField(collection, field, {
    type: "uuid",
    schema: { is_nullable: !opts.required },
    meta: { interface: "select-dropdown-m2o", required: !!opts.required, width: "half", display: "related-values", display_options: { template: opts.template }, ...(opts.note ? { note: opts.note } : {}) },
  });
  await createRelation({ collection, field, related_collection: related, meta: { sort_field: null }, schema: { on_delete: opts.onDelete } });
}

const json = (note: string) => ({
  type: "json",
  schema: { is_nullable: true },
  meta: { interface: "input-code", options: { language: "json" }, special: ["cast-json"], width: "full", note },
});

async function addSystemFields(collection: string): Promise<void> {
  const half = { readonly: true, hidden: true, width: "half" };
  await createField(collection, "user_created", { type: "uuid", meta: { special: ["user-created"], interface: "select-dropdown-m2o", display: "user", ...half } });
  await createRelation({ collection, field: "user_created", related_collection: "directus_users" });
  await createField(collection, "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", display: "datetime", ...half } });
  await createField(collection, "user_updated", { type: "uuid", meta: { special: ["user-updated"], interface: "select-dropdown-m2o", display: "user", ...half } });
  await createRelation({ collection, field: "user_updated", related_collection: "directus_users" });
  await createField(collection, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", display: "datetime", ...half } });
}

async function main() {
  const C = "hoa_minutes_signatures";
  console.log(`\n✍️  ${C}${DRY_RUN ? " (dry run: nothing is written)" : ""}`);
  await createCollection(C, {
    collection: C,
    icon: "draw",
    note: "Typed-name signatures on approved minutes. Read and written only through /api/org/meetings/[id]/papers/minutes.",
    display_template: "{{signed_name}} · {{signed_at}}",
    hidden: true,
  });
  await m2o(C, "organization", "hoa_organizations", { required: true, onDelete: "CASCADE", template: "{{name}}" });
  await m2o(C, "paper", "hoa_meeting_papers", { required: true, onDelete: "CASCADE", template: "{{paper_key}}", note: "The signed minutes" });
  await m2o(C, "signed_by", "directus_users", { onDelete: "SET NULL", template: "{{first_name}} {{last_name}}" });
  await createField(C, "active_key", {
    type: "string",
    schema: { is_nullable: true, is_unique: true },
    meta: { interface: "input", readonly: true, hidden: true, note: "The paper's id while the signature stands; null once withdrawn" },
  });
  const line = (note: string, required = false) => ({ type: "string", schema: { is_nullable: !required }, meta: { interface: "input", readonly: true, required, width: "half", note } });
  const stamp = (note: string, required = false) => ({ type: "timestamp", schema: { is_nullable: !required }, meta: { interface: "datetime", readonly: true, required, width: "half", note } });
  await createField(C, "signed_name", line("The name the person typed as their signature", true));
  await createField(C, "signed_title", line("Their role when they signed, for example Secretary"));
  await createField(C, "signed_at", stamp("Set by the server", true));
  await createField(C, "content_hash", line("Hash of signed_record", true));
  await createField(C, "signed_record", json("What was signed: the posted blocks and the meeting facts the PDF prints"));
  await createField(C, "withdrawn_at", stamp("When the minutes changed after signing; null while it stands"));
  await createField(C, "ip", line("Audit trail, set by the server"));
  await createField(C, "user_agent", { type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", readonly: true, note: "Audit trail, set by the server" } });
  await addSystemFields(C);
  console.log(DRY_RUN ? "\n🔎 Dry run done. Nothing was written." : "\nDone. Next: pnpm snapshot:layout");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
