/**
 * Meeting presentations (docs/spec-meeting-presentations.md): three collections.
 *
 *   hoa_presentations            a deck: title, description, draft or published
 *   hoa_presentation_slides      its slides in `sort` order; each is an image
 *                                (`file`) or a live slide (`live_ref`), never both
 *   hoa_meetings_presentations   which decks a meeting carries, in `sort` order
 *                                (adds the `presentations` alias to hoa_meetings)
 *
 * No permissions here, and none anywhere: no Directus policy reads or writes
 * any of the three. Every read and write is a route under /api/org with the
 * app's token, behind the `meetings` area, as with area grants.
 *
 * Run with: pnpm create:presentations   (add --dry-run to report only)
 * Then:     pnpm setup:permissions:audit (expect nothing to change), pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), and hoa_meetings
 *           (pnpm create:meetings).
 * Idempotent: everything is created only when absent.
 */
import { MAX_ALT_TEXT_LENGTH, MAX_DECK_TITLE_LENGTH, PRESENTATION_STATUSES, SLIDE_KINDS, SLIDE_KIND_KEYS } from "../core/shared/presentations/slides";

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

// ── hoa_presentations ───────────────────────────────────────────────────────

async function createPresentations(): Promise<void> {
  const c = "hoa_presentations";
  console.log(`\n🖼️  ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "slideshow",
    note: "A deck of slides shown at a meeting. Read and written only through /api/org/presentations.",
    display_template: "{{title}} ({{status}})",
    hidden: true,
  });
  await addOrgField(c);
  await createField(c, "title", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_DECK_TITLE_LENGTH },
    meta: { interface: "input", required: true, width: "full" },
  });
  await createField(c, "description", { type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", width: "full" } });
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "draft" },
    meta: dropdown(PRESENTATION_STATUSES.map((s) => ({ text: s === "draft" ? "Draft" : "Published", value: s })), {
      note: "A member sees a deck only when it is published and on a published meeting.",
    }),
  });
  await createField(c, "show_before_meeting", {
    type: "boolean",
    schema: { is_nullable: false, default_value: false },
    meta: { interface: "boolean", special: ["cast-boolean"], width: "half", note: "Off: a member sees the deck only once a meeting it is on has started. On: as soon as it is published on a published meeting." },
  });
  await createField(c, "user_created", { type: "uuid", meta: { special: ["user-created"], interface: "select-dropdown-m2o", display: "user", readonly: true, hidden: true } });
  await createRelation({ collection: c, field: "user_created", related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
  await addDateCreated(c);
  await createField(c, "user_updated", { type: "uuid", meta: { special: ["user-updated"], interface: "select-dropdown-m2o", display: "user", readonly: true, hidden: true } });
  await createRelation({ collection: c, field: "user_updated", related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
  await createField(c, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });
}

// ── hoa_presentation_slides ─────────────────────────────────────────────────

async function createSlides(): Promise<void> {
  const c = "hoa_presentation_slides";
  console.log(`\n🎞️  ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "image",
    note: "One slide of a deck. Exactly one of file (an image slide) / live_ref (a live slide). Read and written only through /api/org/presentations.",
    sort_field: "sort",
    hidden: true,
  });
  await createField(c, "presentation", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { interface: "select-dropdown-m2o", required: true, width: "half", display: "related-values", display_options: { template: "{{title}}" } },
  });
  await createRelation({ collection: c, field: "presentation", related_collection: "hoa_presentations", meta: { one_field: null, sort_field: null }, schema: { on_delete: "CASCADE" } });
  await addOrgField(c, "Copied from the deck by the route, so a slide read is scoped on its own query.");
  await createField(c, "sort", { type: "integer", schema: { is_nullable: false }, meta: { interface: "input", required: true, width: "half" } });
  await createField(c, "kind", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(SLIDE_KIND_KEYS.map((k) => ({ text: SLIDE_KINDS[k].label, value: k })), {
      required: true,
      note: "A key of SLIDE_KINDS (core/shared/presentations/slides.ts). Checked by the route.",
    }),
  });
  await createField(c, "file", {
    type: "uuid",
    schema: { is_nullable: true },
    meta: { interface: "file-image", special: ["file"], width: "half", note: "Image slides only. A record file: served through the asset proxy, never publicly." },
  });
  await createRelation({ collection: c, field: "file", related_collection: "directus_files", meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
  await createField(c, "width", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half", note: "Of the stored image, in pixels" } });
  await createField(c, "height", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half", note: "Of the stored image, in pixels" } });
  await createField(c, "alt_text", {
    type: "text",
    schema: { is_nullable: true },
    meta: { interface: "input-multiline", width: "full", note: `At most ${MAX_ALT_TEXT_LENGTH} characters. Checked by the route.` },
  });
  await createField(c, "live_ref", {
    type: "string",
    schema: { is_nullable: true },
    meta: { interface: "input", width: "half", note: "Live slides only: the id of the record the slide shows, in the collection its kind names." },
  });
  await createField(c, "live_options", {
    type: "json",
    schema: { is_nullable: true },
    meta: { interface: "input-code", special: ["cast-json"], options: { language: "json" }, width: "full", note: "Per-slide settings of a live kind. The poll kind stores nothing here." },
  });
  await addDateCreated(c);
}

// ── hoa_meetings_presentations ──────────────────────────────────────────────

async function createMeetingsPresentations(): Promise<void> {
  const c = "hoa_meetings_presentations";
  console.log(`\n🔗 ${c}`);
  if (!(await exists("/collections/hoa_meetings"))) {
    throw new Error("hoa_meetings does not exist. Run pnpm create:meetings first.");
  }
  await createCollection(c, {
    collection: c,
    icon: "import_export",
    note: "Junction: hoa_meetings ↔ hoa_presentations, in the meeting's order. Read and written only through /api/org/meetings.",
    hidden: true,
  });
  await createField(c, "hoa_meetings_id", { type: "uuid", schema: { is_nullable: false }, meta: { interface: "select-dropdown-m2o", hidden: true } });
  await createField(c, "hoa_presentations_id", { type: "uuid", schema: { is_nullable: false }, meta: { interface: "select-dropdown-m2o", hidden: true } });
  await createField(c, "sort", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", hidden: true } });

  // The alias MEETING_FIELDS reads through (`presentations.hoa_presentations_id.id`).
  await createField("hoa_meetings", "presentations", {
    type: "alias",
    meta: { interface: "list-m2m", special: ["m2m"], width: "full", options: { template: "{{hoa_presentations_id.title}}" } },
  });
  await createRelation({
    collection: c,
    field: "hoa_meetings_id",
    related_collection: "hoa_meetings",
    meta: { one_field: "presentations", junction_field: "hoa_presentations_id", sort_field: "sort" },
    schema: { on_delete: "CASCADE" },
  });
  await createRelation({
    collection: c,
    field: "hoa_presentations_id",
    related_collection: "hoa_presentations",
    meta: { one_field: null, junction_field: "hoa_meetings_id", sort_field: null },
    schema: { on_delete: "CASCADE" },
  });
}

async function main(): Promise<void> {
  console.log(`🚀 Meeting presentations${DRY_RUN ? " (dry run)" : ""}`);
  await createPresentations();
  await createSlides();
  await createMeetingsPresentations();
  console.log("\n🔐 Permissions: none. No policy reads or writes these collections.");
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm setup:permissions:audit, then pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
