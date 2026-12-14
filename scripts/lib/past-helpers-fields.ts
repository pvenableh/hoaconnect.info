/**
 * PB.11's schema change, the past books helper (docs/spec-past-books.md §15
 * PB.11, §11). The command is scripts/add-past-helpers.ts; this is the work,
 * taking the Directus client as an argument so tests run it against a fake one.
 *
 *   past_helpers (new)       One time-limited grant: an active member of the
 *                            community may read Past Years and leave notes on
 *                            rows (`read_note`), and also suggest labels
 *                            (`suggest`). Revoked or expired, it reads nothing.
 *   past_row_notes (new)     A note on one past bank row, by its author (a
 *                            helper or the board). Notes change no figure.
 *   bank_row_lines.suggested_by
 *                            The helper who suggested a line (M2O users).
 *   bank_row_lines.suggested_from
 *                            Gains the choice `helper`.
 *
 * Idempotent: every step reads what is there first and skips what exists. A dry
 * run makes GET requests only. Nothing is written if a field is there as
 * another type, a relation's target is missing, or a policy already names a
 * new collection. The two new collections carry `organization` and are server
 * token only: no permission row is made or changed.
 */

export interface PastHelpersApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface PastHelpersOptions {
  api: PastHelpersApi;
  apply: boolean;
  log?: (line: string) => void;
}

export interface PastHelpersResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export const SERVER_ONLY_COLLECTIONS: readonly string[] = ["past_helpers", "past_row_notes"];

/** `bank_row_lines.suggested_from` gains this choice. */
export const HELPER_CHOICE = { value: "helper", text: "A past books helper" };

// ── Field shapes ─────────────────────────────────────────────────────────────

interface FieldSpec {
  field: string;
  type: string;
  schema?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  relation?: { to: string; onDelete: "SET NULL" | "CASCADE" };
}

const longText = (field: string, note: string): FieldSpec => ({ field, type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", width: "full", note } });
const stamp = (field: string, note: string): FieldSpec => ({ field, type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note } });
const pick = (field: string, note: string, pairs: ReadonlyArray<readonly [string, string]>, fallback: string): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: false, default_value: fallback },
  meta: { interface: "select-dropdown", display: "labels", width: "half", note, options: { choices: pairs.map(([value, text]) => ({ value, text })) } },
});
const m2o = (field: string, to: string, note: string, onDelete: "SET NULL" | "CASCADE" = "SET NULL", required = false): FieldSpec => ({
  field,
  type: "uuid",
  schema: { is_nullable: !required },
  meta: {
    interface: "select-dropdown-m2o",
    special: ["m2o"],
    display: to === "directus_users" ? "user" : "related-values",
    width: "half",
    note,
    ...(required ? { required: true } : {}),
  },
  relation: { to, onDelete },
});
const userField = (field: string, special: "user-created" | "user-updated"): FieldSpec => ({
  ...m2o(field, "directus_users", special === "user-created" ? "Who made it." : "Who changed it last."),
  meta: { special: [special], interface: "select-dropdown-m2o", display: "user", readonly: true, width: "half" },
});
const dateField = (field: string, special: "date-created" | "date-updated"): FieldSpec => ({
  field,
  type: "timestamp",
  schema: { is_nullable: true },
  meta: { special: [special], interface: "datetime", readonly: true, width: "half" },
});
const authorFields = (): FieldSpec[] => [
  userField("user_created", "user-created"),
  dateField("date_created", "date-created"),
  userField("user_updated", "user-updated"),
  dateField("date_updated", "date-updated"),
];
const organization = () => m2o("organization", "hoa_organizations", "The community.", "CASCADE", true);

// ── What is made ─────────────────────────────────────────────────────────────

export const NEW_COLLECTIONS: ReadonlyArray<{ collection: string; icon: string; note: string; fields: () => FieldSpec[] }> = [
  {
    collection: "past_helpers",
    icon: "history_edu",
    note: "A past books helper: an active member given time-limited access to Past Years (spec-past-books §15 PB.11). Server token only.",
    fields: () => [
      organization(),
      m2o("member", "hoa_members", "The helper's membership (active when granted).", "CASCADE", true),
      m2o("user", "directus_users", "The helper's login."),
      pick("level", "Read and note, or read, note and suggest labels.", [["read_note", "Read and note"], ["suggest", "Read, note and suggest"]], "read_note"),
      stamp("expires_at", "When the access ends."),
      m2o("granted_by", "directus_users", "Who granted it."),
      stamp("renewed_at", "When it was last renewed."),
      m2o("renewed_by", "directus_users", "Who renewed it."),
      stamp("revoked_at", "When it was taken back."),
      m2o("revoked_by", "directus_users", "Who took it back."),
      ...authorFields(),
    ],
  },
  {
    collection: "past_row_notes",
    icon: "sticky_note_2",
    note: "A note on a past bank row (spec-past-books §15 PB.11). Changes no figure. Server token only.",
    fields: () => [
      organization(),
      m2o("row", "bank_transactions", "The past bank row.", "CASCADE", true),
      m2o("past_year", "past_years", "The worksheet year, once made."),
      longText("note", "What the author knows about the row."),
      m2o("author", "directus_users", "Who wrote it."),
      m2o("helper", "past_helpers", "The helper grant it was written under, if any."),
      ...authorFields(),
    ],
  },
];

export const NEW_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  { collection: "bank_row_lines", fields: () => [m2o("suggested_by", "directus_users", "The helper who suggested the line.")] },
];

// ── The run ──────────────────────────────────────────────────────────────────

export async function runPastHelpersFields({ api, apply, log = console.log }: PastHelpersOptions): Promise<PastHelpersResult> {
  const changes: string[] = [];
  const change = async (what: string, run: () => Promise<unknown>) => {
    changes.push(what);
    if (!apply) return log(`   🔎 would ${what}`);
    await run();
    log(`   ✅ ${what}`);
  };
  const skip = (what: string) => log(`   ⏭️  ${what}`);
  const list = async (path: string): Promise<any[]> => (await api(path)) ?? [];
  const idOf = (v: any): string | null => (v == null ? null : typeof v === "object" ? String(v.id) : String(v));

  // ── What is there (before any write) ───────────────────────────────────────
  const collections = new Set((await list("/collections")).map((c) => c.collection));
  const fieldRows = await list("/fields");
  const fieldOf = (c: string, f: string) => fieldRows.find((r) => r.collection === c && r.field === f);
  const relations = await list("/relations");
  const hasRelation = (c: string, f: string) => relations.some((r) => r.collection === c && r.field === f && r.related_collection);
  const policies = await list("/policies?fields=id,name,admin_access&limit=-1");
  const policyName = (id: string | null) => policies.find((p) => String(p.id) === id)?.name ?? id ?? "public";
  const rules = (
    await list(`/permissions?filter=${encodeURIComponent(JSON.stringify({ collection: { _in: [...SERVER_ONLY_COLLECTIONS] } }))}&fields=id,policy,collection,action&limit=-1`)
  ).filter((r) => !policies.find((p) => String(p.id) === idOf(r.policy))?.admin_access);

  const all = [...NEW_COLLECTIONS, ...NEW_FIELDS];
  const made = new Set(NEW_COLLECTIONS.map((c) => c.collection));
  const needed = new Set<string>(NEW_FIELDS.map((g) => g.collection));
  const problems: string[] = [];
  for (const group of all) {
    for (const spec of group.fields()) {
      const current = fieldOf(group.collection, spec.field);
      if (current && current.type !== spec.type) problems.push(`${group.collection}.${spec.field} exists as "${current.type}", expected "${spec.type}"`);
      if (spec.relation && !made.has(spec.relation.to)) needed.add(spec.relation.to);
    }
  }
  for (const collection of needed) {
    if (!collections.has(collection) && !collection.startsWith("directus_")) problems.push(`${collection} does not exist`);
    const id = fieldOf(collection, "id");
    if (id && id.type !== "uuid") problems.push(`${collection}.id is "${id.type}", expected "uuid"`);
  }
  for (const r of rules) problems.push(`${r.collection} is server-only but ${policyName(idOf(r.policy))} has ${r.action} on it (permission #${r.id})`);
  const suggestedFrom = fieldOf("bank_row_lines", "suggested_from");
  if (!suggestedFrom) problems.push("bank_row_lines.suggested_from does not exist (run pnpm add:past-books first)");
  else if (suggestedFrom.type !== "string") problems.push(`bank_row_lines.suggested_from exists as "${suggestedFrom.type}", expected "string"`);
  if (problems.length) throw new Error(`Stopped, nothing written:\n  ${problems.join("\n  ")}`);

  log(`\n🔒 Permissions`);
  skip(`no policy rows on ${SERVER_ONLY_COLLECTIONS.join(", ")}, and none is made`);

  // ── Collections and fields ─────────────────────────────────────────────────
  log("\n📁 New collections");
  for (const c of NEW_COLLECTIONS) {
    if (collections.has(c.collection)) skip(`collection ${c.collection} exists`);
    else {
      await change(`create collection ${c.collection} (no policy)`, () =>
        api("/collections", {
          method: "POST",
          body: {
            collection: c.collection,
            meta: { collection: c.collection, icon: c.icon, note: c.note, hidden: true },
            schema: { name: c.collection },
            fields: [{ field: "id", type: "uuid", meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] }, schema: { is_primary_key: true, has_auto_increment: false } }],
          },
        }),
      );
    }
  }

  for (const group of all) {
    log(`\n📁 ${group.collection}`);
    for (const { relation, ...body } of group.fields()) {
      const name = `${group.collection}.${body.field}`;
      if (fieldOf(group.collection, body.field)) skip(`${name} exists`);
      else {
        const extra = [body.schema?.is_nullable === false ? "not null" : "", body.schema?.default_value !== undefined ? `default ${body.schema.default_value}` : ""].filter(Boolean);
        await change(`create ${name} (${[body.type, ...extra].join(", ")})`, () => api(`/fields/${group.collection}`, { method: "POST", body }));
      }
      if (!relation || hasRelation(group.collection, body.field)) continue;
      await change(`relate ${name} → ${relation.to} (on delete ${relation.onDelete})`, () =>
        api("/relations", {
          method: "POST",
          body: { collection: group.collection, field: body.field, related_collection: relation.to, meta: { sort_field: null }, schema: { on_delete: relation.onDelete } },
        }),
      );
    }
  }

  // ── bank_row_lines.suggested_from gains "helper" ───────────────────────────
  log("\n📁 Choices");
  const have: Array<{ value: string; text: string }> = suggestedFrom!.meta?.options?.choices ?? [];
  if (have.some((c) => c.value === HELPER_CHOICE.value)) skip("bank_row_lines.suggested_from has helper");
  else {
    await change(`add choice helper ("${HELPER_CHOICE.text}") to bank_row_lines.suggested_from (was ${have.map((c) => c.value).join(", ") || "none"})`, () =>
      api("/fields/bank_row_lines/suggested_from", {
        method: "PATCH",
        body: { meta: { options: { ...(suggestedFrom!.meta?.options ?? {}), choices: [...have, HELPER_CHOICE] } } },
      }),
    );
  }

  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });
  return { changes };
}
