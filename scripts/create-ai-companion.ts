/**
 * The assistant companion's schema (docs/plan-ai-companion.md §4, package C1).
 *
 *   ai_memories            what the assistant remembers: the board's, or one person's
 *     organization         m2o hoa_organizations, CASCADE
 *     user                 m2o directus_users, CASCADE. Empty = the board's memory.
 *     kind                 fact | preference | instruction | decision | recap
 *     fact                 400 characters
 *     about_type           community | vendor | project | meeting | space | document.
 *                          No value for a member, household or unit: never about a resident (§3.2.3).
 *     about_id, about_label, money
 *     taught_by            m2o directus_users, SET NULL. Who said it.
 *     written_by           person | assistant
 *     learned_via          chat | recap | nightly | review
 *     source_conversation  m2o ai_conversations, SET NULL
 *     source_message       m2o ai_messages, SET NULL
 *     status               active | forgotten | superseded (forgetting keeps the row)
 *     superseded_by        m2o ai_memories, SET NULL
 *     forgotten_by         m2o directus_users, SET NULL
 *     reviewed_at          null until someone has seen a memory learned out of sight
 *     date_created / date_updated
 *
 *   ai_person_profiles     one row per person and community
 *     user                 m2o directus_users, CASCADE
 *     organization         m2o hoa_organizations, CASCADE
 *     memory_enabled       boolean, default true: the person's own off switch
 *     lessons              JSON, at most 8 lines computed by rule from skips and edits
 *     sources              JSON high-water marks for the lesson pass
 *     date_built
 *
 *   ai_actions.feedback    JSON { edits[], reason, note }
 *
 *   hoa_organizations      ai_memory_enabled (default on), ai_background_enabled (default on),
 *                          ai_background_daily_cap (credits per UTC day, see CAP_FIELD)
 *
 * Server token only: no permission row is created on either new collection, and the
 * run fails (before writing anything) if a non-admin policy already holds one. Board
 * memories are the community's data (§3.2.10); they travel in the full export.
 *
 *   pnpm create:ai-companion -- --dry-run   # list what would change, write nothing
 *   pnpm create:ai-companion                # create the collections, fields and relations
 *
 * Idempotent: whatever exists is left alone; an existing field of a different type, or
 * a relation pointing elsewhere, aborts before anything is written. An existing relation
 * is never PATCHed (a meta-only PATCH drops the foreign key on this instance).
 *
 * After the apply: `pnpm generate:types`, then `pnpm snapshot:layout`.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const dryRun = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("Missing DIRECTUS_URL or DIRECTUS_STATIC_TOKEN.");
  process.exit(1);
}

const MEMORIES = "ai_memories";
const PROFILES = "ai_person_profiles";
const ACTIONS = "ai_actions";
const ORGS = "hoa_organizations";

async function directus(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}`, ...init.headers },
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function data(path: string, init?: RequestInit): Promise<any> {
  const res = await directus(path, init);
  if (res.status >= 300) {
    throw new Error(`${res.status} on ${path.split("?")[0]}: ${JSON.stringify(res.body).slice(0, 300)}`);
  }
  return res.body?.data;
}

type FieldDef = Record<string, any> & { field: string; type: string };
type RelationDef = { collection: string; field: string; related: string; on_delete: "CASCADE" | "SET NULL" };

const choices = (pairs: Array<[string, string]>) => pairs.map(([value, text]) => ({ text, value }));

const json = (note: string, readonly = true): Omit<FieldDef, "field"> => ({
  type: "json",
  schema: { is_nullable: true },
  meta: { interface: "input-code", options: { language: "json" }, special: ["cast-json"], readonly, width: "full", note },
});

const dropdown = (field: string, pairs: Array<[string, string]>, note: string, required = false): FieldDef => ({
  field,
  type: "string",
  schema: { is_nullable: !required, max_length: 24 },
  meta: {
    interface: "select-dropdown",
    display: "labels",
    width: "half",
    required,
    options: { choices: choices(pairs) },
    note,
  },
});

const text = (field: string, note: string, maxLength = 255): FieldDef => ({
  field,
  type: "string",
  schema: { is_nullable: true, max_length: maxLength },
  meta: { interface: "input", width: "half", note },
});

const bool = (field: string, note: string, defaultValue: boolean): FieldDef => ({
  field,
  type: "boolean",
  schema: { is_nullable: false, default_value: defaultValue },
  meta: { interface: "boolean", special: ["cast-boolean"], width: "half", note },
});

const timestamp = (field: string, note: string, special?: string): FieldDef => ({
  field,
  type: "timestamp",
  schema: { is_nullable: true },
  meta: { interface: "datetime", readonly: true, width: "half", note, ...(special ? { special: [special] } : {}) },
});

const m2o = (field: string, note: string, required = false): FieldDef => ({
  field,
  type: "uuid",
  schema: { is_nullable: !required },
  meta: { interface: "select-dropdown-m2o", special: ["m2o"], required, width: "half", note },
});

/** Credits per UTC day. Null is the default, scaled by staff (the same shape as Earnest's guard). */
const BACKGROUND_CREDITS_PER_STAFF_DAY = 40;
const CAP_FIELD: FieldDef = {
  field: "ai_background_daily_cap",
  type: "integer",
  schema: { is_nullable: true },
  meta: {
    interface: "input",
    width: "half",
    note: `Credits per UTC day the assistant may spend on background learning for this community (1,000 credits = $1). Empty = the default of ${BACKGROUND_CREDITS_PER_STAFF_DAY} credits for each active staff member; 0 stops it. The platform pays this, not the community.`,
  },
};

const MEMORY_FIELDS: FieldDef[] = [
  m2o("organization", "Whose memory this is.", true),
  m2o("user", "Empty = the board's memory, read by everyone the community lets use the staff assistant. Set = this person's alone."),
  dropdown(
    "kind",
    [
      ["fact", "Fact"],
      ["preference", "Preference"],
      ["instruction", "Instruction"],
      ["decision", "Decision"],
      ["recap", "Recap"],
    ],
    "What sort of memory this is.",
    true,
  ),
  { field: "fact", type: "string", schema: { is_nullable: false, max_length: 400 }, meta: { interface: "input-multiline", width: "full", required: true, note: "The memory itself, 400 characters at most." } },
  dropdown(
    "about_type",
    [
      ["community", "The community"],
      ["vendor", "A vendor"],
      ["project", "A project"],
      ["meeting", "A meeting"],
      ["space", "A space"],
      ["document", "A document"],
    ],
    "What it is about. There is no value for a member, household or unit: a memory is never about a resident.",
  ),
  text("about_id", "The id of the record it is about."),
  text("about_label", "The record's name when the memory was saved."),
  bool("money", "About money: only roles that see money read it.", false),
  m2o("taught_by", "Who said it."),
  dropdown(
    "written_by",
    [
      ["person", "A person"],
      ["assistant", "The assistant"],
    ],
    "Who wrote these words.",
  ),
  dropdown(
    "learned_via",
    [
      ["chat", "In a conversation"],
      ["recap", "From a quiet-thread recap"],
      ["nightly", "From the nightly pass"],
      ["review", "On the review page"],
    ],
    "How the assistant came to know it. Recap and nightly show as Learned overnight until seen.",
  ),
  m2o("source_conversation", "The conversation it came from."),
  m2o("source_message", "The message it came from."),
  {
    ...dropdown(
      "status",
      [
        ["active", "Active"],
        ["forgotten", "Forgotten"],
        ["superseded", "Superseded"],
      ],
      "Forgetting keeps the row with status forgotten.",
      true,
    ),
    schema: { is_nullable: false, max_length: 24, default_value: "active" },
  },
  m2o("superseded_by", "The memory that replaced this one."),
  m2o("forgotten_by", "Who forgot it."),
  timestamp("reviewed_at", "Empty until someone has seen a memory learned out of sight."),
  timestamp("date_created", "When it was written.", "date-created"),
  timestamp("date_updated", "When it last changed.", "date-updated"),
];

const PROFILE_FIELDS: FieldDef[] = [
  m2o("user", "The person.", true),
  m2o("organization", "The community.", true),
  bool("memory_enabled", "The person's own switch. Off: nothing is read from or written to memory in their conversations.", true),
  { field: "lessons", ...json("At most 8 lessons computed by rule from the person's skips and edits. Rebuilt by the app.") },
  { field: "sources", ...json("High-water marks: how far through their decisions the lesson pass has read.") },
  timestamp("date_built", "When the lessons were last built."),
];

const FEEDBACK_FIELD: FieldDef = {
  field: "feedback",
  ...json("{ edits[], reason, note }: why a card was skipped, or which fields were changed before approving. Written only by the app.", false),
};

const ORG_FIELDS: FieldDef[] = [
  bool("ai_memory_enabled", "The community's switch for the assistant's memory. Off: nothing is read and nothing is written.", true),
  bool("ai_background_enabled", "Background learning: a recap after a quiet conversation and a nightly pass. Off stops both.", true),
  CAP_FIELD,
];

const RELATIONS: RelationDef[] = [
  { collection: MEMORIES, field: "organization", related: ORGS, on_delete: "CASCADE" },
  { collection: MEMORIES, field: "user", related: "directus_users", on_delete: "CASCADE" },
  { collection: MEMORIES, field: "taught_by", related: "directus_users", on_delete: "SET NULL" },
  { collection: MEMORIES, field: "forgotten_by", related: "directus_users", on_delete: "SET NULL" },
  { collection: MEMORIES, field: "source_conversation", related: "ai_conversations", on_delete: "SET NULL" },
  { collection: MEMORIES, field: "source_message", related: "ai_messages", on_delete: "SET NULL" },
  { collection: MEMORIES, field: "superseded_by", related: MEMORIES, on_delete: "SET NULL" },
  { collection: PROFILES, field: "user", related: "directus_users", on_delete: "CASCADE" },
  { collection: PROFILES, field: "organization", related: ORGS, on_delete: "CASCADE" },
];

const COLLECTIONS: Array<{ name: string; note: string; template: string; fields: FieldDef[] }> = [
  {
    name: MEMORIES,
    note: "What the assistant remembers, for the board or for one person. Server token only; every read and write goes through the app's own checks.",
    template: "{{kind}} · {{fact}}",
    fields: MEMORY_FIELDS,
  },
  {
    name: PROFILES,
    note: "Per person and community: the memory switch and the lessons learned from their decisions. Server token only.",
    template: "{{user}} · {{organization}}",
    fields: PROFILE_FIELDS,
  },
];

async function collectionExists(collection: string): Promise<boolean> {
  const res = await directus(`/collections/${collection}`);
  if (res.status === 200) return true;
  if (res.status === 403 || res.status === 404) return false;
  throw new Error(`Unexpected answer ${res.status} reading collection ${collection}.`);
}

/** The existing field's type, or null when it is not there. */
async function fieldType(collection: string, field: string): Promise<string | null> {
  const res = await directus(`/fields/${collection}/${field}`);
  if (res.status === 200) return res.body?.data?.type ?? "unknown";
  if (res.status === 403 || res.status === 404) return null;
  throw new Error(`Unexpected answer ${res.status} reading ${collection}.${field}.`);
}

/** The collection a relation points at, or null when there is no relation. */
async function relationTarget(collection: string, field: string): Promise<string | null> {
  const res = await directus(`/relations/${collection}/${field}`);
  if (res.status === 200) return res.body?.data?.related_collection ?? null;
  if (res.status === 403 || res.status === 404) return null;
  throw new Error(`Unexpected answer ${res.status} reading relation ${collection}.${field}.`);
}

type Policy = { id: string; name: string; admin_access: boolean };
type PermRow = { id: number; policy: string | null; action: string };

async function nonAdminRows(collection: string, policies: Map<string, Policy>): Promise<string[]> {
  const rows = (await data(`/permissions?filter[collection][_eq]=${collection}&fields=id,policy,action&limit=-1`)) as PermRow[];
  return rows
    .filter((r) => !(r.policy && policies.get(r.policy)?.admin_access))
    .map((r) => `#${r.id} ${policies.get(r.policy ?? "")?.name ?? r.policy ?? "public"} ${r.action}`);
}

async function main() {
  console.log(`Directus: ${new URL(DIRECTUS_URL!).host} · ${dryRun ? "dry run" : "APPLY"}`);

  // ── Preflight: nothing is written unless every check passes ───────────────
  const policies = new Map(
    ((await data("/policies?fields=id,name,admin_access&limit=-1")) as Policy[]).map((p) => [p.id, p]),
  );
  const problems: string[] = [];
  const exists = new Map<string, boolean>();
  const types = new Map<string, string | null>();
  const key = (c: string, f: string) => `${c}.${f}`;

  const fieldPlan: Array<{ collection: string; def: FieldDef }> = [
    ...COLLECTIONS.flatMap((c) => c.fields.map((def) => ({ collection: c.name, def }))),
    { collection: ACTIONS, def: FEEDBACK_FIELD },
    ...ORG_FIELDS.map((def) => ({ collection: ORGS, def })),
  ];

  for (const c of COLLECTIONS) exists.set(c.name, await collectionExists(c.name));
  for (const target of [ACTIONS, ORGS, "ai_conversations", "ai_messages", "directus_users"]) {
    if (!(await collectionExists(target)) && target !== "directus_users") problems.push(`${target} does not exist.`);
  }
  for (const { collection, def } of fieldPlan) {
    const type = exists.get(collection) === false ? null : await fieldType(collection, def.field);
    types.set(key(collection, def.field), type);
    if (type && type !== def.type) problems.push(`${collection}.${def.field} exists as "${type}", expected "${def.type}".`);
  }
  for (const c of COLLECTIONS) {
    if (!exists.get(c.name)) continue;
    for (const row of await nonAdminRows(c.name, policies)) {
      problems.push(`${c.name} has a non-admin permission row ${row}: remove it (admin token only).`);
    }
  }
  const relTargets = new Map<string, string | null>();
  for (const r of RELATIONS) {
    const target = exists.get(r.collection) === false ? null : await relationTarget(r.collection, r.field);
    relTargets.set(key(r.collection, r.field), target);
    if (target && target !== r.related) problems.push(`${r.collection}.${r.field} relates to ${target}, expected ${r.related}.`);
  }

  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    throw new Error("Preflight failed; nothing was written.");
  }

  // ── Collections and fields ────────────────────────────────────────────────
  let planned = 0;
  for (const c of COLLECTIONS) {
    if (exists.get(c.name)) {
      console.log(`  ✓ ${c.name} exists`);
      continue;
    }
    planned++;
    console.log(`POST /collections ${c.name}`);
    if (dryRun) continue;
    await data("/collections", {
      method: "POST",
      body: JSON.stringify({
        collection: c.name,
        meta: { icon: "psychology", hidden: true, note: c.note, display_template: c.template, sort_field: null },
        schema: { name: c.name },
        fields: [
          {
            field: "id",
            type: "uuid",
            meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] },
            schema: { is_primary_key: true, has_auto_increment: false },
          },
        ],
      }),
    });
    if (!(await collectionExists(c.name))) throw new Error(`${c.name} is missing after the create.`);
    console.log(`  ✅ created ${c.name}`);
  }

  for (const { collection, def } of fieldPlan) {
    if (types.get(key(collection, def.field))) {
      console.log(`  ✓ ${collection}.${def.field} exists`);
      continue;
    }
    planned++;
    console.log(`POST /fields/${collection} ${def.field} (${def.type})`);
    if (dryRun) continue;
    await data(`/fields/${collection}`, { method: "POST", body: JSON.stringify(def) });
    if ((await fieldType(collection, def.field)) !== def.type) throw new Error(`${collection}.${def.field} did not read back.`);
    console.log(`  ✅ ${collection}.${def.field}`);
  }

  // ── Relations: real foreign keys, created with POST only ──────────────────
  for (const r of RELATIONS) {
    const label = `${r.collection}.${r.field} → ${r.related}`;
    if (relTargets.get(key(r.collection, r.field))) {
      console.log(`  ✓ ${label} exists`);
      continue;
    }
    planned++;
    console.log(`POST /relations ${label} (on delete ${r.on_delete})`);
    if (dryRun) continue;
    await data("/relations", {
      method: "POST",
      body: JSON.stringify({
        collection: r.collection,
        field: r.field,
        related_collection: r.related,
        meta: { sort_field: null },
        schema: { on_delete: r.on_delete },
      }),
    });
    const back = await directus(`/relations/${r.collection}/${r.field}`);
    if (back.body?.data?.related_collection !== r.related || !back.body?.data?.schema?.foreign_key_table) {
      throw new Error(`${label} did not read back with a foreign key.`);
    }
    console.log(`  ✅ ${label}`);
  }

  if (dryRun) {
    console.log(`\n(dry run) ${planned} change(s) would be made. No permission rows are created. Nothing written.`);
    return;
  }
  await data("/utils/cache/clear", { method: "POST" });
  console.log(`\nDone (${planned} change(s)). Next: pnpm generate:types && pnpm snapshot:layout`);
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
