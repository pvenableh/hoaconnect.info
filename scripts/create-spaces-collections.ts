/**
 * Spaces (docs/spec-spaces.md, "The records"): parking, storage and other
 * spaces a community assigns to its units, with their maps and the history of
 * who had each.
 *
 *   hoa_space_types        each community's own list, seeded with the three
 *                          defaults on first read (core/shared/spaces/types.ts)
 *   hoa_space_maps         a floor plan (an uploaded image, a record file) or
 *                          a grid of rows × columns
 *   hoa_spaces             one space: label, type, place on a map, status and
 *                          the unit it is currently assigned to
 *   hoa_space_assignments  the history: one row per assignment, at most one
 *                          current (ends_on null) per space
 *
 * Second part (Build order step 3): `hoa_vehicles.space`, an M2O to
 * hoa_spaces, SET NULL: which of its unit's spaces the vehicle uses. Members
 * already read their own hoa_vehicles rows (`memberLevel: read_only`, every
 * field), so the new field needs no permission change; the label behind it
 * is only ever read by routes on the app's token. It replaced the free-text
 * `parking_spot`, dropped by scripts/drop-vehicle-parking-spot.ts. Run after the four collections exist (a rerun of
 * the whole script skips them and adds only this field).
 *
 * No permissions here: no Directus policy reads or writes any of them. Every
 * read and write is a route under /api/org/spaces with the app's token, so the
 * collections stay at permission level none.
 *
 * Run with: pnpm create:spaces   (add --dry-run to report only)
 * Then:     pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_organizations,
 *           hoa_units.
 * Idempotent: everything is created only when absent.
 */
import {
  MAX_ASSIGNMENT_NOTE_LENGTH,
  MAX_GRID_SIZE,
  MAX_SPACE_LABEL_LENGTH,
  MAX_SPACE_MAP_TITLE_LENGTH,
  MAX_SPACE_MEMBER_NOTE_LENGTH,
  MAX_SPACE_TYPE_LABEL_LENGTH,
  SPACE_MAP_KINDS,
  SPACE_STATUSES,
} from "../core/shared/spaces/records";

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

const longText = (note: string) => ({
  type: "text",
  schema: { is_nullable: true },
  meta: { interface: "input-multiline", width: "full", note },
});

/** A nullable M2O, SET NULL: the row outlives what it points at. */
async function addOptionalRelation(collection: string, field: string, related: string, template: string, note: string): Promise<void> {
  await createField(collection, field, { type: "uuid", schema: { is_nullable: true }, meta: m2o(template, note) });
  await createRelation({ collection, field, related_collection: related, meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
}

async function addSort(collection: string): Promise<void> {
  await createField(collection, "sort", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half", hidden: true } });
}

async function addDateUpdated(collection: string): Promise<void> {
  await createField(collection, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });
}

const wholeNumber = (note: string, extra: Record<string, any> = {}) => ({
  type: "integer",
  schema: { is_nullable: true },
  meta: { interface: "input", width: "half", note, ...extra },
});

const share = (note: string) => ({
  type: "decimal",
  schema: { is_nullable: true, numeric_precision: 7, numeric_scale: 6 },
  meta: { interface: "input", width: "half", note },
});

// ── hoa_space_types ─────────────────────────────────────────────────────────

async function createTypes(): Promise<void> {
  const c = "hoa_space_types";
  console.log(`\n🏷️  ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "category",
    note: "A community's space types (Parking space, Storage locker, …), in sort order. Seeded with the defaults on first read; edited by whoever runs spaces through /api/org/spaces/types.",
    display_template: "{{label}}",
    sort_field: "sort",
    hidden: true,
  });
  await addOrgField(c);
  await createField(c, "label", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_SPACE_TYPE_LABEL_LENGTH },
    meta: { interface: "input", required: true, width: "half", note: "Unique in the community, case ignored. Checked by the route." },
  });
  await createField(c, "icon", {
    type: "string",
    schema: { is_nullable: true, max_length: 40 },
    meta: { interface: "input", width: "half", note: "A lucide icon name from SPACE_TYPE_ICONS (core/shared/spaces/types.ts). Checked by the route." },
  });
  await createField(c, "sort", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half" } });
  await createField(c, "archived", flag("No longer offered for new spaces; spaces that have it keep it. A type in use is archived, never deleted."));
  await addDateCreated(c);
}

// ── hoa_space_maps ──────────────────────────────────────────────────────────

async function createMaps(): Promise<void> {
  const c = "hoa_space_maps";
  console.log(`\n🗺️  ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "map",
    note: "A map of spaces: a floor plan (an image with pins) or a grid of cells. Read and written only through /api/org/spaces/maps.",
    display_template: "{{title}}",
    sort_field: "sort",
    hidden: true,
  });
  await addOrgField(c);
  await createField(c, "title", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_SPACE_MAP_TITLE_LENGTH },
    meta: { interface: "input", required: true, width: "full", note: "\"Garage level P1\"." },
  });
  await createField(c, "kind", {
    type: "string",
    schema: { is_nullable: false, default_value: "floor_plan" },
    meta: dropdown(choicesOf(SPACE_MAP_KINDS), { required: true, note: "Floor plan: an image with pins. Grid: rows × columns, one space per cell." }),
  });
  await createField(c, "image", {
    type: "uuid",
    schema: { is_nullable: true },
    meta: { interface: "file-image", special: ["file"], width: "half", note: "Floor plans: the plan, a record file (record-space-map) in Records › Spaces, served through the asset proxy." },
  });
  await createRelation({ collection: c, field: "image", related_collection: "directus_files", meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
  await createField(c, "width", wholeNumber("The stored image's width in pixels.", { readonly: true }));
  await createField(c, "height", wholeNumber("The stored image's height in pixels.", { readonly: true }));
  await createField(c, "grid_rows", wholeNumber(`Grids: rows, 1–${MAX_GRID_SIZE}.`));
  await createField(c, "grid_columns", wholeNumber(`Grids: columns, 1–${MAX_GRID_SIZE}.`));
  await createField(c, "sort", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half" } });
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── hoa_spaces ──────────────────────────────────────────────────────────────

async function createSpaces(): Promise<void> {
  const c = "hoa_spaces";
  console.log(`\n🅿️  ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "local_parking",
    note: "A space the community assigns to a unit: a parking space, a storage locker, a bike rack slot. Read and written only through /api/org/spaces.",
    display_template: "{{label}}",
    sort_field: "sort",
    hidden: true,
  });
  await addOrgField(c);
  await addOptionalRelation(c, "type", "hoa_space_types", "{{label}}", "The community's space type.");
  await createField(c, "label", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_SPACE_LABEL_LENGTH },
    meta: { interface: "input", required: true, width: "half", note: "\"P-14\", \"Locker 7\". Unique in the community, case ignored. Checked by the route." },
  });
  await addOptionalRelation(c, "map", "hoa_space_maps", "{{title}}", "Empty: on no map, still in the list.");
  await createField(c, "pin_x", share("Floor plans: the pin across the image, as a share 0–1, so it survives a resized image."));
  await createField(c, "pin_y", share("Floor plans: the pin down the image, as a share 0–1."));
  await createField(c, "grid_row", wholeNumber("Grids: the cell's row, from 1."));
  await createField(c, "grid_column", wholeNumber("Grids: the cell's column, from 1."));
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "available" },
    meta: dropdown(choicesOf(SPACE_STATUSES), { note: "Assigned is set by the assignment routes only." }),
  });
  await addOptionalRelation(c, "current_unit", "hoa_units", "{{unit_number}}", "The current assignment's unit, kept by the routes so a list never reads history.");
  await createField(c, "notes", longText("The board's notes (\"EV charger\", \"low clearance\"). Never shown to members. At most 1 000 characters."));
  await createField(c, "member_note", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_SPACE_MEMBER_NOTE_LENGTH },
    meta: { interface: "input", width: "full", note: "Shown to the unit it is assigned to (\"Fob opens the left gate\")." },
  });
  await addSort(c);
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── hoa_space_assignments ───────────────────────────────────────────────────

async function createAssignments(): Promise<void> {
  const c = "hoa_space_assignments";
  console.log(`\n📜 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "history",
    note: "Who had each space, when. At most one row per space with ends_on empty (the current one); the id is a UUIDv5 of (space, starts_on), so a double click writes one.",
    display_template: "{{unit_number}} from {{starts_on}}",
    hidden: true,
  });
  await createField(c, "space", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { ...m2o("{{label}}"), required: true },
  });
  await createRelation({ collection: c, field: "space", related_collection: "hoa_spaces", meta: { one_field: null, sort_field: null }, schema: { on_delete: "CASCADE" } });
  await addOrgField(c);
  await addOptionalRelation(c, "unit", "hoa_units", "{{unit_number}}", "Empty once the unit is deleted; unit_number stays.");
  await createField(c, "unit_number", {
    type: "string",
    schema: { is_nullable: true, max_length: 255 },
    meta: { interface: "input", width: "half", note: "The unit's number when assigned, frozen, so history reads after a rename or delete." },
  });
  await createField(c, "starts_on", {
    type: "date",
    schema: { is_nullable: false },
    meta: { interface: "datetime", display: "datetime", required: true, width: "half", note: "Its date of record. Today or earlier, never later." },
  });
  await createField(c, "ends_on", {
    type: "date",
    schema: { is_nullable: true },
    meta: { interface: "datetime", display: "datetime", width: "half", note: "Empty: the current assignment. Its last day otherwise." },
  });
  await createField(c, "note", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_ASSIGNMENT_NOTE_LENGTH },
    meta: { interface: "input", width: "full" },
  });
  await addUserField(c, "assigned_by", "Who assigned it.");
  await addUserField(c, "ended_by", "Who released or replaced it.");
  await addDateCreated(c);
}

// ── hoa_vehicles.space (part two) ──────────────────────────────────────────

async function createVehicleSpace(): Promise<void> {
  const c = "hoa_vehicles";
  console.log(`\n🚗 ${c}.space`);
  await requireCollection(c, "the vehicles setup");
  await addOptionalRelation(
    c,
    "space",
    "hoa_spaces",
    "{{label}}",
    "One of its unit's current spaces, or empty. Checked by the vehicle routes; cleared when the space is released or reassigned. Replaces parking_spot."
  );
}

async function main(): Promise<void> {
  console.log(`🚀 Spaces${DRY_RUN ? " (dry run)" : ""}`);
  await requireCollection("hoa_organizations", "the organizations setup");
  await requireCollection("hoa_units", "the units setup");
  await createTypes();
  await createMaps();
  await createSpaces();
  await createAssignments();
  await createVehicleSpace();
  console.log("\n🔐 Permissions: none. No policy reads or writes the space collections; hoa_vehicles.space rides the existing member read.");
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
