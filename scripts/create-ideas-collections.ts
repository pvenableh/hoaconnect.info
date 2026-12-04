/**
 * Ideas (docs/spec-ideas.md, "The records"): what members would like the
 * community to do, the front of the loop idea → decision → project → ledger.
 *
 *   hoa_idea_categories  each community's own list, seeded with the defaults
 *                        on first read (core/shared/ideas/categories.ts)
 *   hoa_ideas            one idea; status, the board's note, hidden, the
 *                        decision it was put to and the project it started,
 *                        support and comment counts kept by the routes
 *   hoa_ideas_images     M2M idea ↔ directus_files, ordered (record files)
 *   hoa_idea_supports    one member's support; id UUIDv5 of (idea, member)
 *   hoa_idea_reports     a member's report; one open per (idea, reporter)
 *   hoa_idea_events      the idea's own status history, append-only
 *
 * No permissions here: no Directus policy reads or writes any of them. Every
 * read and write is a route under /api/org/ideas with the app's token, so the
 * collections stay at permission level none.
 *
 * Run with: pnpm create:ideas   (add --dry-run to report only)
 * Then:     pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_organizations,
 *           hoa_members, hoa_polls, hoa_projects.
 * Idempotent: everything is created only when absent.
 */
import {
  IDEA_REPORT_REASONS,
  IDEA_REPORT_STATUSES,
  IDEA_STATUSES,
  MAX_CATEGORY_LABEL_LENGTH,
  MAX_HIDDEN_REASON_LENGTH,
  MAX_IDEA_IMAGES,
  MAX_IDEA_TITLE_LENGTH,
} from "../core/shared/ideas/records";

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

const m2o = (template: string, note?: string) => ({
  interface: "select-dropdown-m2o",
  width: "half",
  display: "related-values",
  display_options: { template },
  ...(note ? { note } : {}),
});

/** A required M2O to its idea, CASCADE: the row goes with the idea. */
async function addIdeaField(collection: string): Promise<void> {
  await createField(collection, "idea", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { ...m2o("{{title}}"), required: true },
  });
  await createRelation({ collection, field: "idea", related_collection: "hoa_ideas", meta: { one_field: null, sort_field: null }, schema: { on_delete: "CASCADE" } });
}

/** A nullable M2O to an account, SET NULL: the row outlives the account. */
async function addUserField(collection: string, field: string, note: string): Promise<void> {
  await createField(collection, field, {
    type: "uuid",
    schema: { is_nullable: true },
    meta: m2o("{{first_name}} {{last_name}}", note),
  });
  await createRelation({ collection, field, related_collection: "directus_users", meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
}

async function addDateCreated(collection: string): Promise<void> {
  await createField(collection, "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, hidden: true } });
}

const flag = (note: string) => ({
  type: "boolean",
  schema: { is_nullable: false, default_value: false },
  meta: { interface: "boolean", special: ["cast-boolean"], width: "half", note },
});

const counter = (note: string) => ({
  type: "integer",
  schema: { is_nullable: false, default_value: 0 },
  meta: { interface: "input", width: "half", readonly: true, note },
});

const longText = (note: string) => ({
  type: "text",
  schema: { is_nullable: true },
  meta: { interface: "input-multiline", width: "full", note },
});

// ── hoa_idea_categories ─────────────────────────────────────────────────────

async function createCategories(): Promise<void> {
  const c = "hoa_idea_categories";
  console.log(`\n🏷️  ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "label",
    note: "A community's idea categories, in sort order. Seeded with the defaults on first read; edited by whoever runs ideas through /api/org/ideas/categories.",
    display_template: "{{label}}",
    sort_field: "sort",
    hidden: true,
  });
  await addOrgField(c);
  await createField(c, "label", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_CATEGORY_LABEL_LENGTH },
    meta: { interface: "input", required: true, width: "half", note: "Unique in the community, case ignored. Checked by the route." },
  });
  await createField(c, "sort", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half" } });
  await createField(c, "archived", flag("No longer offered for new ideas; ideas that have it keep it. A category in use is archived, never deleted."));
  await addDateCreated(c);
}

// ── hoa_ideas and its images junction ───────────────────────────────────────

async function createIdeas(): Promise<void> {
  const c = "hoa_ideas";
  console.log(`\n💡 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "lightbulb",
    note: "Something a member would like the community to do. Read and written only through /api/org/ideas.",
    display_template: "{{title}}",
    hidden: true,
  });
  await addOrgField(c);
  await createField(c, "title", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_IDEA_TITLE_LENGTH },
    meta: { interface: "input", required: true, width: "full" },
  });
  await createField(c, "body", {
    type: "text",
    schema: { is_nullable: false },
    meta: { interface: "input-multiline", required: true, width: "full", note: "Plain text with line breaks, at most 5 000 characters. Checked by the route." },
  });
  await createField(c, "category", {
    type: "uuid",
    schema: { is_nullable: true },
    meta: m2o("{{label}}", "The community's category. Empty shows as Other."),
  });
  await createRelation({ collection: c, field: "category", related_collection: "hoa_idea_categories", meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "submitted" },
    meta: dropdown(choicesOf(IDEA_STATUSES), { note: "Changed by the status route (core/shared/ideas/status.ts); voting is set when the linked decision opens." }),
  });
  await createField(c, "status_note", longText("The board's words on the latest status change. Required on declined. At most 1 000 characters."));
  await createField(c, "status_changed_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", display: "datetime", width: "half", readonly: true } });
  await createField(c, "is_anonymous", flag("Hide the author from other members. Whoever runs ideas still sees the name."));
  await createField(c, "is_hidden", flag("Hidden by a moderator: absent for members, kept for the author and whoever runs ideas."));
  await createField(c, "hidden_reason", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_HIDDEN_REASON_LENGTH },
    meta: { interface: "input", width: "full" },
  });
  await createField(c, "decision", {
    type: "uuid",
    schema: { is_nullable: true },
    meta: m2o("{{title}}", "The decision it was put to."),
  });
  await createRelation({ collection: c, field: "decision", related_collection: "hoa_polls", meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
  await createField(c, "project", {
    type: "uuid",
    schema: { is_nullable: true },
    meta: m2o("{{title}}", "The project it started."),
  });
  await createRelation({ collection: c, field: "project", related_collection: "hoa_projects", meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
  await createField(c, "support_count", counter("Kept by the support route, so a list never reads every support row."));
  await createField(c, "comment_count", counter("Kept by the comment routes."));
  // Authored with createAsCaller, so user_created is the member, not the token's user.
  await createField(c, "user_created", { type: "uuid", meta: { special: ["user-created"], interface: "select-dropdown-m2o", display: "user", readonly: true, hidden: true } });
  await createRelation({ collection: c, field: "user_created", related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
  await addDateCreated(c);
  await createField(c, "user_updated", { type: "uuid", meta: { special: ["user-updated"], interface: "select-dropdown-m2o", display: "user", readonly: true, hidden: true } });
  await createRelation({ collection: c, field: "user_updated", related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
  await createField(c, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });
}

async function createIdeaImages(): Promise<void> {
  const junction = "hoa_ideas_images";
  console.log(`\n🖼️  ${junction}`);
  await createCollection(junction, {
    collection: junction,
    icon: "image",
    note: "Junction: hoa_ideas ↔ directus_files (images), in sort order. Read and written only through /api/org/ideas.",
    hidden: true,
  });
  await createField(junction, "hoa_ideas_id", { type: "uuid", schema: { is_nullable: false }, meta: { interface: "select-dropdown-m2o", hidden: true } });
  await createField(junction, "directus_files_id", { type: "uuid", schema: { is_nullable: false }, meta: { interface: "file", special: ["file"], hidden: true } });
  await createField(junction, "sort", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", hidden: true } });
  await createField("hoa_ideas", "images", {
    type: "alias",
    meta: { interface: "files", special: ["files"], width: "full", note: `Images, at most ${MAX_IDEA_IMAGES}. Record files: served through the asset proxy, never publicly.` },
  });
  await createRelation({
    collection: junction,
    field: "hoa_ideas_id",
    related_collection: "hoa_ideas",
    meta: { one_field: "images", junction_field: "directus_files_id", sort_field: "sort" },
    schema: { on_delete: "CASCADE" },
  });
  await createRelation({
    collection: junction,
    field: "directus_files_id",
    related_collection: "directus_files",
    meta: { one_field: null, junction_field: "hoa_ideas_id", sort_field: null },
    schema: { on_delete: "CASCADE" },
  });
}

// ── hoa_idea_supports ───────────────────────────────────────────────────────

async function createSupports(): Promise<void> {
  const c = "hoa_idea_supports";
  console.log(`\n👍 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "thumb_up",
    note: "One member's support of an idea. The id is a UUIDv5 of (idea, member), so a double click cannot support twice. Only whoever runs ideas sees who.",
    hidden: true,
  });
  await addIdeaField(c);
  await addOrgField(c);
  await createField(c, "member", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { ...m2o("{{first_name}} {{last_name}}"), required: true },
  });
  await createRelation({ collection: c, field: "member", related_collection: "hoa_members", meta: { one_field: null, sort_field: null }, schema: { on_delete: "CASCADE" } });
  await addUserField(c, "user", "The member's account when they supported. Set by the route, not stamped.");
  await addDateCreated(c);
}

// ── hoa_idea_reports ────────────────────────────────────────────────────────

async function createReports(): Promise<void> {
  const c = "hoa_idea_reports";
  console.log(`\n🚩 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "flag",
    note: "A member's report of an idea, for the Moderation page. One open report per (idea, reporter).",
    display_template: "{{reason}} ({{status}})",
    hidden: true,
  });
  await addIdeaField(c);
  await addOrgField(c);
  await addUserField(c, "reporter", "Who reported it.");
  await createField(c, "reason", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(choicesOf(IDEA_REPORT_REASONS), { required: true }),
  });
  await createField(c, "details", longText("At most 1 000 characters. Checked by the route."));
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "open" },
    meta: dropdown(choicesOf(IDEA_REPORT_STATUSES), { note: "Dismissed: the idea stays. Actioned: the idea was hidden." }),
  });
  await createField(c, "resolution_note", longText("Why it was dismissed or actioned."));
  await addUserField(c, "resolved_by", "Who dismissed or actioned it.");
  await createField(c, "resolved_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", display: "datetime", width: "half", readonly: true } });
  await addDateCreated(c);
}

// ── hoa_idea_events ─────────────────────────────────────────────────────────

async function createEvents(): Promise<void> {
  const c = "hoa_idea_events";
  console.log(`\n📜 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "history",
    note: "An idea's own status history, append-only, shown on its page as a timeline. The ledger carries only the outcomes.",
    display_template: "{{from_status}} → {{to_status}}",
    hidden: true,
  });
  await addIdeaField(c);
  await addOrgField(c);
  await createField(c, "from_status", {
    type: "string",
    schema: { is_nullable: true },
    meta: dropdown(choicesOf(IDEA_STATUSES), { note: "Empty on the row that records the idea's creation." }),
  });
  await createField(c, "to_status", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(choicesOf(IDEA_STATUSES), { required: true }),
  });
  await createField(c, "note", longText("The note given with the change, if any."));
  await addUserField(c, "actor", "Who made the change. Empty when the decision opening made it on its own.");
  await createField(c, "at", { type: "timestamp", schema: { is_nullable: false }, meta: { interface: "datetime", display: "datetime", required: true, width: "half" } });
}

async function main(): Promise<void> {
  console.log(`🚀 Ideas${DRY_RUN ? " (dry run)" : ""}`);
  await requireCollection("hoa_organizations", "the organizations setup");
  await requireCollection("hoa_members", "the members setup");
  await requireCollection("hoa_polls", "pnpm create:polls");
  await requireCollection("hoa_projects", "pnpm create:projects");
  await createCategories();
  await createIdeas();
  await createIdeaImages();
  await createSupports();
  await createReports();
  await createEvents();
  console.log("\n🔐 Permissions: none. No policy reads or writes the idea collections.");
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
