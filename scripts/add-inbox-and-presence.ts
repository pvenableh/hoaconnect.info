/**
 * Schema for package S.1 of docs/plan-inbox-and-presence.md: the inbox (§2.2) and
 * editing presence (§3.1).
 *
 *   hoa_threads          one row per record that has ever had a comment
 *     thread_key         UNIQUE: <organization>|<target_collection>|<target_id>
 *     organization       m2o hoa_organizations, CASCADE
 *     target_collection, target_id, title, date_updated (auto-stamped)
 *
 *   hoa_thread_follows   one row per person in a thread: the inbox row
 *     follow_key         UNIQUE: <thread>|<user>
 *     thread             m2o hoa_threads, CASCADE
 *     user               m2o directus_users, CASCADE
 *     organization       m2o hoa_organizations, CASCADE
 *     unread, muted      boolean, default false
 *     last_activity_at, last_read_at   timestamp
 *     last_actor         m2o directus_users, SET NULL
 *
 *   hoa_presence         one row per editor per record, server-written
 *     presence_key       UNIQUE: <organization>|<user>|<target_collection>|<target_id>
 *     organization       m2o hoa_organizations, CASCADE
 *     user               m2o directus_users, CASCADE
 *     target_collection, target_id, beat_at
 *
 * "Unique together": Directus's fields API declares only single-field unique
 * constraints (the same limit scripts/create-funds-dedupe-keys.ts works around), so each
 * table gets one required unique string the app computes from the parts. The parts
 * stay as plain columns for filtering. The plan's wording ("unique together") is met by
 * the key, not by a composite index.
 *
 * Permissions. hoa_threads and hoa_presence: no non-admin permission row (the
 * server's admin token writes and reads them; the run aborts before writing if a
 * non-admin row already exists). hoa_thread_follows: HOA Member and HOA Admin get
 * one `read` row, filtered to their own rows (user = $CURRENT_USER), fields id,
 * unread, muted, for the live badge. No create, update or delete for anyone.
 *
 *   pnpm dotenv -- tsx scripts/add-inbox-and-presence.ts --dry-run   # print every change, write nothing
 *   pnpm dotenv -- tsx scripts/add-inbox-and-presence.ts             # apply, one write every 20 s
 *   pnpm dotenv -- tsx scripts/add-inbox-and-presence.ts --pace=5000 # apply, faster (ms between writes)
 *
 * Idempotent: an existing collection, field, relation or permission row is left
 * alone; a field of a different type aborts before anything is written. Relations
 * are created by POST only (a meta-only relation PATCH drops the foreign key). After
 * an apply the script re-reads every relation and fails unless the database foreign
 * key is present.
 *
 * Nothing here sends email or touches any member's data. After the apply:
 * `pnpm generate:types`, then `pnpm snapshot:layout`.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const dryRun = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("Missing DIRECTUS_URL or DIRECTUS_STATIC_TOKEN.");
  process.exit(1);
}

const THREADS = "hoa_threads";
const FOLLOWS = "hoa_thread_follows";
const PRESENCE = "hoa_presence";
const MEMBER_POLICIES = ["HOA Member", "HOA Admin"];

// Pacing. Every schema write makes Directus reload its whole schema, and a run of
// them back to back took the server down on 2026-12-18. `--pace=<ms>` waits that
// long after each write (default 20 s), a read waits a tenth of it, and before each
// write the server must answer a ping quickly or the run backs off, then stops.
const PACE_MS = Number(process.argv.find((a) => a.startsWith("--pace="))?.split("=")[1] ?? 20_000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitUntilCalm(): Promise<void> {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const started = Date.now();
    try {
      const res = await fetch(`${DIRECTUS_URL}/server/ping`, { signal: AbortSignal.timeout(8_000) });
      const took = Date.now() - started;
      if (res.ok && took < 2_500) return;
      console.log(`  … server slow (${res.status} in ${took} ms), waiting 45 s (${attempt}/5)`);
    } catch {
      console.log(`  … server not answering, waiting 45 s (${attempt}/5)`);
    }
    await sleep(45_000);
  }
  throw new Error("The server is not calm enough to write to. Stopped; rerun later (the script picks up where it left off).");
}

async function directus(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
  const write = !!init.method && init.method !== "GET";
  if (write && !dryRun) await waitUntilCalm();
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}`, ...init.headers },
  });
  const text = await res.text();
  if (!dryRun) await sleep(write ? PACE_MS : Math.round(PACE_MS / 10));
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function data(path: string, init?: RequestInit): Promise<any> {
  const res = await directus(path, init);
  if (res.status >= 300) {
    throw new Error(`${res.status} on ${path.split("?")[0]}: ${JSON.stringify(res.body).slice(0, 300)}`);
  }
  return res.body?.data;
}

// ── Field definitions ───────────────────────────────────────────────────────

type FieldDef = Record<string, any> & { field: string; type: string };

const m2o = (field: string, note: string, required = true): FieldDef => ({
  field,
  type: "uuid",
  schema: { is_nullable: !required },
  meta: { interface: "select-dropdown-m2o", special: ["m2o"], required, readonly: true, width: "half", note },
});

const text = (field: string, note: string, opts: { max?: number; required?: boolean; unique?: boolean } = {}): FieldDef => ({
  field,
  type: "string",
  schema: { is_nullable: !(opts.required ?? true), max_length: opts.max ?? 255, ...(opts.unique ? { is_unique: true } : {}) },
  meta: { interface: "input", readonly: true, required: opts.required ?? true, width: "half", note },
});

const bool = (field: string, note: string): FieldDef => ({
  field,
  type: "boolean",
  schema: { is_nullable: false, default_value: false },
  meta: { interface: "boolean", special: ["cast-boolean"], readonly: true, width: "half", note },
});

const stamp = (field: string, note: string, special?: string): FieldDef => ({
  field,
  type: "timestamp",
  schema: { is_nullable: true },
  meta: { interface: "datetime", readonly: true, width: "half", note, ...(special ? { special: [special] } : {}) },
});

const idField = {
  field: "id",
  type: "uuid",
  meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] },
  schema: { is_primary_key: true, has_auto_increment: false },
};

type Relation = { collection: string; field: string; related: string; onDelete: "CASCADE" | "SET NULL" };

type Spec = { collection: string; note: string; icon: string; template: string; fields: FieldDef[]; relations: Relation[] };

const SPECS: Spec[] = [
  {
    collection: THREADS,
    icon: "forum",
    note: "One row per record that has had a comment (inbox plan §2.2). Server token only.",
    template: "{{title}}",
    fields: [
      text("thread_key", "Unique: organization|target_collection|target_id.", { unique: true }),
      m2o("organization", "The community."),
      text("target_collection", "The record's collection.", { max: 64 }),
      text("target_id", "The record's id (string to tolerate uuid/int keys).", { max: 64 }),
      text("title", "The record's name, restamped on each new comment.", { required: false }),
      stamp("date_updated", "Stamped on every write.", "date-updated"),
    ],
    relations: [{ collection: THREADS, field: "organization", related: "hoa_organizations", onDelete: "CASCADE" }],
  },
  {
    collection: FOLLOWS,
    icon: "notifications",
    note: "One row per person in a thread: the inbox row (inbox plan §2.2). Written by the server; members read their own id, unread, muted.",
    template: "{{thread}} · {{user}}",
    fields: [
      text("follow_key", "Unique: thread|user.", { unique: true }),
      m2o("thread", "The thread."),
      m2o("user", "The follower."),
      m2o("organization", "The community."),
      bool("unread", "New activity since last_read_at. A muted row never turns unread."),
      bool("muted", "Stop-following state."),
      stamp("last_activity_at", "Latest activity this person may see."),
      m2o("last_actor", "Who did the latest thing.", false),
      stamp("last_read_at", "When this person last opened the thread."),
    ],
    relations: [
      { collection: FOLLOWS, field: "thread", related: THREADS, onDelete: "CASCADE" },
      { collection: FOLLOWS, field: "user", related: "directus_users", onDelete: "CASCADE" },
      { collection: FOLLOWS, field: "organization", related: "hoa_organizations", onDelete: "CASCADE" },
      { collection: FOLLOWS, field: "last_actor", related: "directus_users", onDelete: "SET NULL" },
    ],
  },
  {
    collection: PRESENCE,
    icon: "edit",
    note: "Who is editing which record right now (presence plan §3.1). Server token only; no read for anyone.",
    template: "{{user}} · {{target_collection}}",
    fields: [
      text("presence_key", "Unique: organization|user|target_collection|target_id.", { unique: true }),
      m2o("organization", "The community."),
      m2o("user", "The editor."),
      text("target_collection", "The record's collection.", { max: 64 }),
      text("target_id", "The record's id.", { max: 64 }),
      { ...stamp("beat_at", "Latest heartbeat; fresh for 40 s."), schema: { is_nullable: false }, meta: { interface: "datetime", readonly: true, required: true, width: "half" } },
    ],
    relations: [
      { collection: PRESENCE, field: "organization", related: "hoa_organizations", onDelete: "CASCADE" },
      { collection: PRESENCE, field: "user", related: "directus_users", onDelete: "CASCADE" },
    ],
  },
];

const FOLLOW_READ = {
  permissions: { user: { _eq: "$CURRENT_USER" } },
  validation: null,
  fields: ["id", "unread", "muted"],
};

// ── Reads ───────────────────────────────────────────────────────────────────

async function collectionExists(collection: string): Promise<boolean> {
  const res = await directus(`/collections/${collection}`);
  if (res.status === 200) return true;
  if (res.status === 403 || res.status === 404) return false;
  throw new Error(`Unexpected answer ${res.status} reading collection ${collection}.`);
}

async function fieldType(collection: string, field: string): Promise<string | null> {
  const res = await directus(`/fields/${collection}/${field}`);
  if (res.status === 200) return res.body?.data?.type ?? "unknown";
  if (res.status === 403 || res.status === 404) return null;
  throw new Error(`Unexpected answer ${res.status} reading ${collection}.${field}.`);
}

/** The relation row, with `schema` non-null only when the database foreign key exists. */
async function relationState(r: Relation): Promise<"ok" | "no-fk" | "missing"> {
  const res = await directus(`/relations/${r.collection}/${r.field}`);
  if (res.status !== 200) return "missing";
  const d = res.body?.data;
  if (d?.related_collection !== r.related) return "missing";
  return d?.schema?.foreign_key_table === r.related ? "ok" : "no-fk";
}

type Policy = { id: string; name: string; admin_access: boolean };
type PermRow = { id: number; policy: string | null; action: string; fields: string[] | null };

async function permRows(collection: string): Promise<PermRow[]> {
  return (await data(`/permissions?filter[collection][_eq]=${collection}&fields=id,policy,action,fields&limit=-1`)) as PermRow[];
}

async function main() {
  console.log(`Directus: ${new URL(DIRECTUS_URL!).host} · ${dryRun ? "dry run" : "APPLY"}`);

  // ── Preflight: nothing is written unless every check passes ───────────────
  const policies = (await data("/policies?fields=id,name,admin_access&limit=-1")) as Policy[];
  const byId = new Map(policies.map((p) => [p.id, p]));
  const targets = MEMBER_POLICIES.map((name) => ({ name, policy: policies.find((p) => p.name === name) }));
  const problems: string[] = [];
  for (const t of targets) if (!t.policy) problems.push(`Policy "${t.name}" not found.`);

  const existing = new Map<string, boolean>();
  const types = new Map<string, string | null>();
  for (const spec of SPECS) {
    const exists = await collectionExists(spec.collection);
    existing.set(spec.collection, exists);
    for (const f of spec.fields) {
      const t = exists ? await fieldType(spec.collection, f.field) : null;
      types.set(`${spec.collection}.${f.field}`, t);
      if (t && t !== f.type) problems.push(`${spec.collection}.${f.field} exists as "${t}", expected "${f.type}".`);
    }
    if (!exists) continue;
    for (const row of await permRows(spec.collection)) {
      const p = row.policy ? byId.get(row.policy) : undefined;
      if (p?.admin_access) continue;
      const label = `#${row.id} ${p?.name ?? row.policy ?? "public"} ${row.action}`;
      const isOwnFollowRead = spec.collection === FOLLOWS && row.action === "read" && p && MEMBER_POLICIES.includes(p.name);
      if (!isOwnFollowRead) problems.push(`${spec.collection} has a non-admin permission row ${label}: remove it (server-written only).`);
    }
  }
  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    throw new Error("Preflight failed; nothing was written.");
  }

  let planned = 0;

  for (const spec of SPECS) {
    console.log(`\n── ${spec.collection}`);
    if (existing.get(spec.collection)) {
      console.log(`  ✓ ${spec.collection} exists`);
    } else {
      planned++;
      console.log(`POST /collections ${spec.collection}  (uuid primary key, hidden)`);
      if (!dryRun) {
        await data("/collections", {
          method: "POST",
          body: JSON.stringify({
            collection: spec.collection,
            meta: { icon: spec.icon, hidden: true, note: spec.note, display_template: spec.template, sort_field: null },
            schema: { name: spec.collection },
            fields: [idField],
          }),
        });
        if (!(await collectionExists(spec.collection))) throw new Error(`${spec.collection} is missing after the create.`);
        console.log(`  ✅ created ${spec.collection}`);
      }
    }

    for (const def of spec.fields) {
      if (types.get(`${spec.collection}.${def.field}`)) {
        console.log(`  ✓ ${spec.collection}.${def.field} exists`);
        continue;
      }
      planned++;
      const flags = [def.schema?.is_unique ? "UNIQUE" : "", def.schema?.is_nullable === false ? "required" : ""].filter(Boolean).join(", ");
      console.log(`POST /fields/${spec.collection} ${def.field} (${def.type}${flags ? `, ${flags}` : ""})`);
      if (dryRun) continue;
      await data(`/fields/${spec.collection}`, { method: "POST", body: JSON.stringify(def) });
      if ((await fieldType(spec.collection, def.field)) !== def.type) throw new Error(`${spec.collection}.${def.field} did not read back.`);
      console.log(`  ✅ ${spec.collection}.${def.field}`);
    }

    for (const r of spec.relations) {
      const state = existing.get(spec.collection) ? await relationState(r) : "missing";
      const label = `${r.collection}.${r.field} → ${r.related} (on delete ${r.onDelete})`;
      if (state === "ok") {
        console.log(`  ✓ ${label} exists`);
        continue;
      }
      planned++;
      if (state === "no-fk") {
        // A relation row without its database foreign key: delete and recreate by POST.
        console.log(`DELETE + POST /relations ${label}  (row exists without its foreign key)`);
        if (!dryRun) await data(`/relations/${r.collection}/${r.field}`, { method: "DELETE" });
      } else {
        console.log(`POST /relations ${label}`);
      }
      if (dryRun) continue;
      await data("/relations", {
        method: "POST",
        body: JSON.stringify({
          collection: r.collection,
          field: r.field,
          related_collection: r.related,
          meta: { sort_field: null },
          schema: { on_delete: r.onDelete },
        }),
      });
      console.log(`  ✅ ${label}`);
    }
  }

  // ── Permissions ───────────────────────────────────────────────────────────
  console.log(`\n── permissions`);
  console.log(`  · ${THREADS}, ${PRESENCE}: no permission row for any non-admin policy (server token only)`);
  for (const t of targets) {
    const rows = existing.get(FOLLOWS)
      ? ((await data(
          `/permissions?filter[policy][_eq]=${t.policy!.id}&filter[collection][_eq]=${FOLLOWS}&filter[action][_eq]=read&fields=id,permissions,fields&limit=-1`,
        )) as Array<{ id: number; permissions: any; fields: string[] | null }>)
      : [];
    const row = rows[0];
    const same =
      row && JSON.stringify(row.permissions) === JSON.stringify(FOLLOW_READ.permissions) && JSON.stringify(row.fields) === JSON.stringify(FOLLOW_READ.fields);
    if (same) {
      console.log(`  ✓ ${t.name}: ${FOLLOWS} read (own rows; id, unread, muted) exists`);
      continue;
    }
    planned++;
    console.log(`${row ? "PATCH" : "POST"} /permissions ${t.name} ${FOLLOWS} read  filter user = $CURRENT_USER, fields [${FOLLOW_READ.fields.join(", ")}]`);
    if (dryRun) continue;
    if (row) await data(`/permissions/${row.id}`, { method: "PATCH", body: JSON.stringify(FOLLOW_READ) });
    else await data("/permissions", { method: "POST", body: JSON.stringify({ policy: t.policy!.id, collection: FOLLOWS, action: "read", ...FOLLOW_READ }) });
    console.log(`  ✅ ${t.name}: ${FOLLOWS} read`);
  }

  if (dryRun) {
    console.log(`\n(dry run) ${planned} change(s) would be made. Nothing written.`);
    return;
  }

  // ── Re-check the schema: every relation must have kept its foreign key ────
  console.log(`\n── re-check`);
  const bad: string[] = [];
  for (const spec of SPECS) {
    for (const r of spec.relations) {
      const state = await relationState(r);
      console.log(`  ${state === "ok" ? "✓" : "✗"} ${r.collection}.${r.field} → ${r.related}: ${state}`);
      if (state !== "ok") bad.push(`${r.collection}.${r.field}`);
    }
    for (const f of spec.fields) {
      if (f.schema?.is_unique) {
        const res = await directus(`/fields/${spec.collection}/${f.field}`);
        const unique = res.body?.data?.schema?.is_unique === true;
        console.log(`  ${unique ? "✓" : "✗"} ${spec.collection}.${f.field} unique`);
        if (!unique) bad.push(`${spec.collection}.${f.field} unique`);
      }
    }
  }
  if (bad.length) throw new Error(`Re-check failed: ${bad.join(", ")}. Fix by DELETE + POST, not PATCH.`);

  await data("/utils/cache/clear", { method: "POST" });
  console.log(`\nDone (${planned} change(s)). Next: pnpm generate:types && pnpm snapshot:layout`);
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
