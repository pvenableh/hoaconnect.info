/**
 * The operator's history of AI turns and assistant-settings changes
 * (docs/plan-ai-access.md §2.15–2.21, §4 P8).
 *
 *   ai_activity            one row per AI turn, on every surface
 *     organization         m2o hoa_organizations, CASCADE
 *     user                 m2o directus_users, SET NULL: the person who asked
 *     surface              ask | assistant | draft | email | landing | director
 *     route                answer | cached | compose | reason; null where there is no router
 *     why                  the router's reason ("action", "nothing_found", …), which tells a question
 *                          the records could not answer apart from a request to do something
 *     subject              the topic key from core/shared/ai/subject.ts
 *     question, answer,    the content. Null when the community opted out, and nulled after 12 months.
 *     citations
 *     entity_type          the focused record's type, if any
 *     conversation,        plain ids, no foreign key: deleting a conversation or a ledger row must not
 *     transaction          rewrite the history
 *     credits, input_tokens, output_tokens, model, date_created
 *
 *   ai_activity_views      who opened a turn's content, and when
 *     viewer               m2o directus_users, SET NULL
 *     activity             m2o ai_activity, CASCADE
 *     date_created
 *
 *   ai_settings_changes    every change to a community's assistant settings
 *     organization         m2o hoa_organizations, CASCADE
 *     actor                m2o directus_users, SET NULL
 *     kind                 what changed (switches, audiences, member override, opt-out, cap)
 *     subject_member       m2o hoa_members, SET NULL: the member an override is about
 *     before, after        json
 *     date_created
 *
 *   hoa_organizations.ai_improve_opt_in   boolean, default true. Off: turns are
 *                          counted but no text is kept.
 *
 * Operator data: the three collections are admin token only. No permission row
 * is created on them, and the run fails (before writing anything) if a
 * non-admin policy already holds one. No community role, community admin
 * included, reads or writes them.
 *
 * The community field is read by the HOA Admin role like its other settings, so
 * it is appended to that role's read row (those rows list fields by name). It is
 * written only by the app's server routes, so it is taken out of any non-admin
 * create, update or share row that would grant it.
 *
 *   pnpm add:ai-activity -- --dry-run   # list what would change, write nothing
 *   pnpm add:ai-activity                # create the collections, fields and the read grant
 *
 * Idempotent: an existing collection, field or relation is left alone; an
 * existing field of a different type aborts before anything is written.
 *
 * After the apply: `pnpm generate:types`, then `pnpm snapshot:layout` (batched
 * reads drop fields the snapshot does not know).
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const dryRun = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("Missing DIRECTUS_URL or DIRECTUS_STATIC_TOKEN.");
  process.exit(1);
}

const ORG = "hoa_organizations";
const OPT_IN = "ai_improve_opt_in";
const ADMIN_ROLE_POLICY = "HOA Admin";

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
type RelationDef = { field: string; related: string; onDelete: "CASCADE" | "SET NULL" };
type CollectionDef = {
  collection: string;
  icon: string;
  note: string;
  fields: FieldDef[];
  relations: RelationDef[];
};

const m2o = (field: string, template: string, required = false): FieldDef => ({
  field,
  type: "uuid",
  schema: { is_nullable: !required },
  meta: {
    interface: "select-dropdown-m2o",
    special: ["m2o"],
    required,
    readonly: true,
    width: "half",
    display: "related-values",
    display_options: { template },
  },
});

const plainId = (field: string, note: string): FieldDef => ({
  field,
  type: "uuid",
  schema: { is_nullable: true },
  meta: { interface: "input", readonly: true, width: "half", note },
});

const short = (field: string, length: number, note: string, nullable = true): FieldDef => ({
  field,
  type: "string",
  schema: { is_nullable: nullable, max_length: length },
  meta: { interface: "input", readonly: true, width: "half", note },
});

const longText = (field: string, note: string): FieldDef => ({
  field,
  type: "text",
  schema: { is_nullable: true },
  meta: { interface: "input-multiline", readonly: true, width: "full", note },
});

const json = (field: string, note: string): FieldDef => ({
  field,
  type: "json",
  schema: { is_nullable: true },
  meta: {
    interface: "input-code",
    options: { language: "json" },
    special: ["cast-json"],
    readonly: true,
    width: "full",
    note,
  },
});

const count = (field: string, note: string): FieldDef => ({
  field,
  type: "integer",
  schema: { is_nullable: false, default_value: 0 },
  meta: { interface: "input", readonly: true, width: "half", note },
});

const dateCreated: FieldDef = {
  field: "date_created",
  type: "timestamp",
  schema: { is_nullable: true },
  meta: { special: ["date-created"], interface: "datetime", readonly: true, width: "half" },
};

const PERSON = "{{first_name}} {{last_name}}";
const ORG_NAME = "{{name}}";

// Order matters: ai_activity_views relates to ai_activity.
const COLLECTIONS: CollectionDef[] = [
  {
    collection: "ai_activity",
    icon: "history",
    note: "One row per AI turn (platform operator only). Text is masked, absent when the community opted out, and dropped after 12 months.",
    fields: [
      m2o("organization", ORG_NAME, true),
      m2o("user", PERSON),
      short("surface", 16, "ask | assistant | draft | email | landing | director", false),
      short("route", 16, "answer | cached | compose | reason. Null where there is no router."),
      short("why", 24, "The router's reason for the route."),
      short("subject", 40, "Topic key (core/shared/ai/subject.ts)."),
      longText("question", "What was asked, emails and phone numbers masked."),
      longText("answer", "What was answered, emails and phone numbers masked."),
      json("citations", "The citations as they were returned."),
      short("entity_type", 40, "The focused record's type, if any."),
      plainId("conversation", "ai_conversations id (no foreign key)."),
      plainId("transaction", "ai_transactions id (no foreign key)."),
      count("credits", "Credits charged."),
      count("input_tokens", "Model input tokens."),
      count("output_tokens", "Model output tokens."),
      short("model", 80, "Model id, or records / cache."),
      dateCreated,
    ],
    relations: [
      { field: "organization", related: ORG, onDelete: "CASCADE" },
      { field: "user", related: "directus_users", onDelete: "SET NULL" },
    ],
  },
  {
    collection: "ai_activity_views",
    icon: "visibility",
    note: "Who opened a turn's content, and when (platform operator only).",
    fields: [m2o("viewer", PERSON), m2o("activity", "{{surface}} · {{subject}}", true), dateCreated],
    relations: [
      { field: "viewer", related: "directus_users", onDelete: "SET NULL" },
      { field: "activity", related: "ai_activity", onDelete: "CASCADE" },
    ],
  },
  {
    collection: "ai_settings_changes",
    icon: "tune",
    note: "Changes to a community's assistant settings (platform operator only).",
    fields: [
      m2o("organization", ORG_NAME, true),
      m2o("actor", PERSON),
      short("kind", 32, "What changed.", false),
      m2o("subject_member", PERSON),
      json("before", "The setting before the change."),
      json("after", "The setting after the change."),
      dateCreated,
    ],
    relations: [
      { field: "organization", related: ORG, onDelete: "CASCADE" },
      { field: "actor", related: "directus_users", onDelete: "SET NULL" },
      { field: "subject_member", related: "hoa_members", onDelete: "SET NULL" },
    ],
  },
];

const OPT_IN_FIELD: FieldDef = {
  field: OPT_IN,
  type: "boolean",
  schema: { is_nullable: false, default_value: true },
  meta: {
    interface: "boolean",
    special: ["cast-boolean"],
    readonly: true,
    width: "half",
    note: "\"Help improve the assistant\". Off: AI turns are counted but no text is kept. Written only by the app's server routes.",
  },
};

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

type Policy = { id: string; name: string; admin_access: boolean };
type PermRow = { id: number; policy: string | null; action: string; fields: string[] | null };

/** Non-admin permission rows on a collection (public rows have policy null). */
async function nonAdminRows(collection: string, policies: Map<string, Policy>): Promise<Array<PermRow & { label: string }>> {
  const rows = (await data(
    `/permissions?filter[collection][_eq]=${collection}&fields=id,policy,action,fields&limit=-1`,
  )) as PermRow[];
  return rows
    .filter((r) => !(r.policy && policies.get(r.policy)?.admin_access))
    .map((r) => ({ ...r, label: `#${r.id} ${policies.get(r.policy ?? "")?.name ?? r.policy ?? "public"} ${r.action}` }));
}

async function patchFields(row: PermRow & { label: string }, to: string[]) {
  await data(`/permissions/${row.id}`, { method: "PATCH", body: JSON.stringify({ fields: to }) });
  const back = ((await data(`/permissions/${row.id}?fields=fields`)) as { fields: string[] }).fields;
  if (JSON.stringify(back) !== JSON.stringify(to)) throw new Error(`${row.label}: read-back differs`);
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
  for (const { collection, fields } of COLLECTIONS) {
    exists.set(collection, await collectionExists(collection));
    if (exists.get(collection)) {
      for (const def of fields) {
        const type = await fieldType(collection, def.field);
        types.set(`${collection}.${def.field}`, type);
        if (type && type !== def.type) problems.push(`${collection}.${def.field} exists as "${type}", expected "${def.type}".`);
      }
    }
    for (const row of await nonAdminRows(collection, policies)) {
      problems.push(`${collection} has a non-admin permission row ${row.label}: remove it (admin token only).`);
    }
  }

  const optInType = await fieldType(ORG, OPT_IN);
  if (optInType && optInType !== "boolean") problems.push(`${ORG}.${OPT_IN} exists as "${optInType}", expected "boolean".`);
  const orgRows = await nonAdminRows(ORG, policies);
  const adminReads = orgRows.filter((r) => r.action === "read" && policies.get(r.policy ?? "")?.name === ADMIN_ROLE_POLICY);
  if (!adminReads.length) problems.push(`No "${ADMIN_ROLE_POLICY}" read row on ${ORG}: the community admin could not read ${OPT_IN}.`);

  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    throw new Error("Preflight failed; nothing was written.");
  }

  // ── Collections, fields, relations ────────────────────────────────────────
  let planned = 0;
  for (const { collection, icon, note, fields, relations } of COLLECTIONS) {
    if (exists.get(collection)) {
      console.log(`  ✓ ${collection} exists`);
    } else {
      planned++;
      console.log(`POST /collections ${collection}`);
      if (!dryRun) {
        await data("/collections", {
          method: "POST",
          body: JSON.stringify({
            collection,
            meta: { icon, hidden: true, note, sort_field: null },
            schema: { name: collection },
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
        if (!(await collectionExists(collection))) throw new Error(`${collection} is missing after the create.`);
        console.log(`  ✅ created ${collection}`);
      }
    }

    for (const def of fields) {
      if (types.get(`${collection}.${def.field}`)) {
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

    for (const { field, related, onDelete } of relations) {
      const current = await directus(`/relations/${collection}/${field}`);
      if (current.status === 200 && current.body?.data?.related_collection === related) {
        console.log(`  ✓ ${collection}.${field} → ${related} exists`);
        continue;
      }
      planned++;
      console.log(`POST /relations ${collection}.${field} → ${related} (on delete ${onDelete})`);
      if (dryRun) continue;
      await data("/relations", {
        method: "POST",
        body: JSON.stringify({
          collection,
          field,
          related_collection: related,
          meta: { sort_field: null },
          schema: { on_delete: onDelete },
        }),
      });
      const back = await directus(`/relations/${collection}/${field}`);
      if (back.body?.data?.related_collection !== related) throw new Error(`${collection}.${field} relation did not read back.`);
      console.log(`  ✅ ${collection}.${field} → ${related}`);
    }
  }

  // ── hoa_organizations.ai_improve_opt_in ──────────────────────────────────
  if (optInType) {
    console.log(`  ✓ ${ORG}.${OPT_IN} exists`);
  } else {
    planned++;
    console.log(`POST /fields/${ORG} ${OPT_IN} (boolean, default true)`);
    console.log(JSON.stringify(OPT_IN_FIELD, null, 2));
    if (!dryRun) {
      await data(`/fields/${ORG}`, { method: "POST", body: JSON.stringify(OPT_IN_FIELD) });
      if ((await fieldType(ORG, OPT_IN)) !== "boolean") throw new Error(`${ORG}.${OPT_IN} did not read back.`);
      console.log(`  ✅ ${ORG}.${OPT_IN}`);
    }
  }

  // ── Permission rows on hoa_organizations ─────────────────────────────────
  // Writes: the app's server routes only. A "*" row is expanded to the other fields.
  const allFields = ((await data(`/fields/${ORG}`)) as { field: string }[]).map((f) => f.field);
  for (const row of orgRows.filter((r) => ["create", "update", "share"].includes(r.action))) {
    const current = row.fields ?? [];
    const wildcard = current.includes("*");
    if (!wildcard && !current.includes(OPT_IN)) continue;
    const to = (wildcard ? allFields : current).filter((f) => f !== OPT_IN);
    planned++;
    console.log(`  → ${row.label}: ${wildcard ? `["*"] expanded to ${to.length} fields` : `${OPT_IN} removed`}`);
    if (!dryRun) await patchFields(row, to);
  }

  // Reads: the community admin's role sees it like its other settings.
  for (const row of adminReads) {
    const current = row.fields ?? [];
    if (current.includes("*") || current.includes(OPT_IN)) {
      console.log(`  ✓ ${row.label} already grants ${OPT_IN}`);
      continue;
    }
    planned++;
    console.log(`PATCH /permissions/${row.id} ${row.label}: add ${OPT_IN}`);
    if (!dryRun) await patchFields(row, [...current, OPT_IN]);
  }

  if (dryRun) {
    console.log(`\n(dry run) ${planned} change(s) would be made. Nothing written.`);
    return;
  }
  if (planned) await data("/utils/cache/clear", { method: "POST" });
  console.log(`\nDone (${planned} change(s)). Next: pnpm generate:types && pnpm snapshot:layout`);
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
