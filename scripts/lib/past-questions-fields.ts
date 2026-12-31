/**
 * The schema change for questions put to a named person about past finances
 * (docs/plan-finance-open-questions.md §5, OQ.1). The command is
 * scripts/add-past-questions.ts; this is the work, taking the Directus client
 * as an argument so tests run it against a fake one.
 *
 *   past_questions (new)       One question, who it is for, what it is about,
 *                              its state and its answer. Changes no figure.
 *   past_question_rows (new)   A past bank row a question is about. `row` is
 *                              emptied when its statement is removed;
 *                              `row_text` still says what it was.
 *
 * Idempotent: every step reads what is there first and skips what exists. A dry
 * run makes GET requests only. Nothing is written if a field is there as
 * another type, a relation's target is missing, or a policy already names a
 * new collection. Both collections carry `organization` and are server token
 * only: no permission row is made or changed.
 */

export interface PastQuestionsApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface PastQuestionsOptions {
  api: PastQuestionsApi;
  apply: boolean;
  log?: (line: string) => void;
}

export interface PastQuestionsResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export const SERVER_ONLY_COLLECTIONS: readonly string[] = ["past_questions", "past_question_rows"];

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
    collection: "past_questions",
    icon: "contact_support",
    note: "A question about past finances, put to one person (docs/plan-finance-open-questions.md). Changes no figure. Server token only.",
    fields: () => [
      organization(),
      { ...longText("question", "What is asked."), schema: { is_nullable: false } },
      m2o("asked_member", "hoa_members", "The person asked."),
      m2o("asked_user", "directus_users", "Their login when asked."),
      m2o("asked_by", "directus_users", "Who asked."),
      pick("state", "Open until answered; closed once someone has read the answer.", [["open", "Open"], ["answered", "Answered"], ["closed", "Closed"]], "open"),
      { field: "year", type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half", note: "The past fiscal year it is about, if any." } },
      m2o("account", "bank_accounts", "The bank account it is about, if any."),
      m2o("statement", "bank_statement_imports", "The uploaded statement it is about, if any."),
      m2o("file", "directus_files", "A file the asker attached."),
      longText("answer", "The answer."),
      m2o("answer_file", "directus_files", "A file attached to the answer."),
      m2o("answered_by", "directus_users", "Who typed the answer: the person asked, or whoever wrote it down for them."),
      stamp("answered_at", "When it was answered."),
      m2o("helper", "past_helpers", "The helper grant it was answered under, if any."),
      m2o("closed_by", "directus_users", "Who closed it."),
      stamp("closed_at", "When it was closed."),
      longText("closed_note", "Why it was closed; needed when there is no answer."),
      m2o("follows", "past_questions", "The question this follows up, if any."),
      ...authorFields(),
    ],
  },
  {
    collection: "past_question_rows",
    icon: "link",
    note: "A past bank row a question is about (docs/plan-finance-open-questions.md). Server token only.",
    fields: () => [
      organization(),
      m2o("question", "past_questions", "The question.", "CASCADE", true),
      m2o("row", "bank_transactions", "The past bank row; empty once its statement is removed."),
      { field: "row_text", type: "string", schema: { is_nullable: true, max_length: 300 }, meta: { interface: "input", width: "full", note: "The row's date, name and amount when asked." } },
      ...authorFields(),
    ],
  },
];

// ── The run ──────────────────────────────────────────────────────────────────

export async function runPastQuestionsFields({ api, apply, log = console.log }: PastQuestionsOptions): Promise<PastQuestionsResult> {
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

  const all = NEW_COLLECTIONS;
  const made = new Set(NEW_COLLECTIONS.map((c) => c.collection));
  const needed = new Set<string>();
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

  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });
  return { changes };
}
