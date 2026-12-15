/**
 * Creates hoa_meeting_papers: a meeting's agenda and its minutes, each one row
 * holding an ordered array of blocks (docs/plan-meeting-papers.md §8).
 *
 *   blocks          the working copy (JSON)
 *   posted_blocks   what members see; null until posted
 *   paper_key       "<meeting>:<kind>", unique: one agenda and one set of minutes
 *                   per meeting. Directus enforces uniqueness on one column only,
 *                   so the pair is folded into this key (as hoa_meeting_rsvps does
 *                   with rsvp_key); the routes always set it.
 *
 * Run with: pnpm create:meeting-papers   (add --dry-run to report only; read-only)
 * Then:     pnpm generate:types is NOT needed (core/types/directus.ts is hand-written
 *           for this collection), but run pnpm snapshot:layout.
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 * Idempotent: everything is created only when absent.
 *
 * Permissions: none for any role. Every read and write is a route under
 * /api/org/meetings/[id]/papers with the app's token, behind the meeting's
 * audience and the meetings grant; a member's read returns `posted_blocks` and
 * never `blocks`. This script adds no policy and scripts/setup-directus-permissions.ts
 * grants none.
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

const choice = (list: readonly string[]) => list.map((v) => ({ text: v[0]!.toUpperCase() + v.slice(1), value: v }));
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
  const C = "hoa_meeting_papers";
  console.log(`\n📄 ${C}${DRY_RUN ? " (dry run: nothing is written)" : ""}`);
  await createCollection(C, {
    collection: C,
    icon: "description",
    note: "A meeting's agenda or minutes as blocks. Read and written only through /api/org/meetings/[id]/papers.",
    display_template: "{{meeting.title}} · {{kind}} · {{status}}",
    hidden: true,
  });
  await m2o(C, "organization", "hoa_organizations", { required: true, onDelete: "CASCADE", template: "{{name}}" });
  await m2o(C, "meeting", "hoa_meetings", { required: true, onDelete: "CASCADE", template: "{{title}}" });
  await createField(C, "kind", {
    type: "string",
    schema: { is_nullable: false },
    meta: { interface: "select-dropdown", required: true, width: "half", options: { choices: choice(["agenda", "minutes"]) } },
  });
  await createField(C, "paper_key", {
    type: "string",
    schema: { is_nullable: false, is_unique: true },
    meta: { interface: "input", readonly: true, hidden: true, note: "<meeting>:<kind>, one agenda and one set of minutes per meeting" },
  });
  await createField(C, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "draft" },
    meta: { interface: "select-dropdown", required: true, width: "half", options: { choices: choice(["draft", "posted", "approved"]) }, note: "approved is minutes only" },
  });
  await createField(C, "blocks", json("The working copy: an array of blocks (core/shared/meetings/paper/blocks.ts)"));
  await createField(C, "posted_blocks", json("What members see; null until posted"));
  const stamp = (note: string) => ({ type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note } });
  await createField(C, "posted_at", stamp("First posted"));
  await m2o(C, "posted_by", "directus_users", { onDelete: "SET NULL", template: "{{first_name}} {{last_name}}", note: "Whoever posted the latest version" });
  await createField(C, "revised_at", stamp("Latest repost; null until reposted"));
  await createField(C, "approved_at", { type: "date", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note: "Minutes only" } });
  await m2o(C, "approved_at_meeting", "hoa_meetings", { onDelete: "SET NULL", template: "{{title}}", note: "The meeting that approved the minutes" });
  await m2o(C, "pdf_file", "directus_files", { onDelete: "SET NULL", template: "{{filename_download}}", note: "The stored PDF (a later package)" });
  await createField(C, "sent_at", stamp("The last notification (a later package)"));
  await createField(C, "sent_count", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half" } });
  await addSystemFields(C);
  console.log(DRY_RUN ? "\n🔎 Dry run done. Nothing was written." : "\nDone. Next: pnpm snapshot:layout");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
