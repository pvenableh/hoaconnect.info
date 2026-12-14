/**
 * Phase 5's one schema change (package 5.1a, docs/spec-payments-onboarding.md
 * §9). The command is scripts/add-onboarding-fields.ts; this is the work,
 * taking the Directus client as an argument so tests run it against a fake one.
 *
 *   hoa_units.address            json: { line1, line2, city, state, zip }.
 *   hoa_units.account_number     string(60): the old system's account number.
 *                                Unique per community, checked by the route.
 *   hoa_members.import_ref       string(80): <importId>:<line>:<slot>, so a
 *                                retried import finds what it made.
 *   hoa_organizations.payments_launch
 *                                json: the go-live steps a person ticks (§5.3).
 *   setup_imports (new)          One import of homes and owners (§2.6).
 *   launch_kits (new)            One launch letter and email kit (§4.5).
 *   hoa_emails.kind,
 *   hoa_email_recipients.suppressed_reason
 *                                Gain `launch_kit` and `private`, only where
 *                                the field is there as a closed choice list.
 *
 * Idempotent: every step reads what is there first and skips what exists, so a
 * run stopped part way (Directus answers 503 "Under pressure" at times) is
 * finished by running it again. A dry run makes GET requests only. Nothing is
 * written if a field is there as another type, a relation's target is missing,
 * or a policy already names a new collection. The two new collections carry
 * `organization` and are server token only: no permission row is made for them.
 * `address`, `account_number` and `payments_launch` are written by the app's
 * routes only, so no non-admin create, update or share rule may grant them
 * (core/shared/roles/admin-shut-fields.ts).
 */
import { ADMIN_SHUT_FIELDS } from "../../core/shared/roles/admin-shut-fields";

export interface OnboardingApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface OnboardingOptions {
  api: OnboardingApi;
  apply: boolean;
  log?: (line: string) => void;
}

export interface OnboardingResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export const SERVER_ONLY_COLLECTIONS: readonly string[] = ["setup_imports", "launch_kits"];

/** New fields on existing collections that only the server's routes write. */
export const SHUT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  hoa_units: ["address", "account_number"],
  hoa_organizations: ["payments_launch"],
};

/** Added only to a field that is already a closed choice list (§9). */
export const NEW_CHOICES: ReadonlyArray<{ collection: string; field: string; choice: { value: string; text: string } }> = [
  { collection: "hoa_emails", field: "kind", choice: { value: "launch_kit", text: "Launch letter" } },
  { collection: "hoa_email_recipients", field: "suppressed_reason", choice: { value: "private", text: "HOA Connect is private" } },
];

// ── Field shapes ─────────────────────────────────────────────────────────────

interface FieldSpec {
  field: string;
  type: string;
  schema?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  relation?: { to: string; onDelete: "SET NULL" | "CASCADE" };
}

const str = (field: string, note: string, max = 255, extra: { unique?: boolean } = {}): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: true, max_length: max, ...(extra.unique ? { is_unique: true } : {}) },
  meta: { interface: "input", width: "half", note },
});
const longText = (field: string, note: string): FieldSpec => ({ field, type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", width: "full", note } });
const integer = (field: string, note: string): FieldSpec => ({ field, type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half", note } });
const stamp = (field: string, note: string): FieldSpec => ({ field, type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note } });
const json = (field: string, note: string): FieldSpec => ({
  field,
  type: "json",
  schema: { is_nullable: true },
  meta: { interface: "input-code", options: { language: "json" }, special: ["cast-json"], width: "full", note },
});
/** A dropdown, not null, starting at its first choice. */
const pick = (field: string, note: string, pairs: ReadonlyArray<readonly [string, string]>): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: false, default_value: pairs[0]![0] },
  meta: { interface: "select-dropdown", display: "labels", width: "half", note, options: { choices: pairs.map(([value, text]) => ({ value, text })) } },
});
const m2o = (field: string, to: string, note: string, onDelete: "SET NULL" | "CASCADE" = "SET NULL", required = false): FieldSpec => ({
  field,
  type: "uuid",
  schema: { is_nullable: !required },
  meta: {
    interface: to === "directus_files" ? "file" : "select-dropdown-m2o",
    special: [to === "directus_files" ? "file" : "m2o"],
    display: to === "directus_users" ? "user" : "related-values",
    width: "half",
    note,
    ...(required ? { required: true } : {}),
  },
  relation: { to, onDelete },
});
const organization = () => m2o("organization", "hoa_organizations", "The community.", "CASCADE", true);
const dateCreated = (): FieldSpec => ({
  field: "date_created",
  type: "timestamp",
  schema: { is_nullable: true },
  meta: { special: ["date-created"], interface: "datetime", readonly: true, width: "half" },
});

// ── What is made ─────────────────────────────────────────────────────────────

export const NEW_COLLECTIONS: ReadonlyArray<{ collection: string; icon: string; note: string; fields: () => FieldSpec[] }> = [
  {
    collection: "setup_imports",
    icon: "upload_file",
    note: "One import of homes and owners (spec-payments-onboarding §2.6). Server token only.",
    fields: () => [
      organization(),
      pick("kind", "What was imported.", [["homes", "Homes and owners"]]),
      pick("status", "Imported, or undone.", [["imported", "Imported"], ["undone", "Undone"]]),
      m2o("file", "directus_files", "The file as uploaded."),
      str("file_name", "The file's name."),
      str("file_sha256", "The file's SHA-256.", 64),
      json("column_map", "Which column is which, offered again next time."),
      // Unique per community: one string carries both.
      str("client_key", "Replay key, <organization>:<clientKey>.", 255, { unique: true }),
      str("fingerprint", "The plan the person checked.", 64),
      json("counts", "Homes and owners made, the same and changed."),
      json("made", "{ units, members, links }: the ids made, for Undo."),
      json("changes", "The changes applied, with the old values."),
      json("balances", "The file's balance lines."),
      m2o("created_by", "directus_users", "Who imported it."),
      dateCreated(),
      stamp("undone_at", "When it was undone."),
      m2o("undone_by", "directus_users", "Who undid it."),
    ],
  },
  {
    collection: "launch_kits",
    icon: "mail",
    note: "The launch letter and email kit (spec-payments-onboarding §4.5). Server token only.",
    fields: () => [
      organization(),
      pick("status", "One current kit per community.", [["current", "Current"], ["replaced", "Replaced"]]),
      stamp("as_of", "When the letters' figures were read."),
      str("subject", "The email's subject."),
      longText("intro", "The board's opening words."),
      str("sign_off", "The sign-off."),
      integer("households", "Households that get a letter."),
      integer("letters_only", "Households with no email."),
      json("no_code", "[{ memberId, why }]: households with no pay link."),
      integer("total_cents", "To pay now, all households, in cents."),
      m2o("letters_file", "directus_files", "The letters as one PDF."),
      stamp("previewed_at", "When a letter was last previewed."),
      m2o("previewed_by", "directus_users", "Who previewed it."),
      m2o("email", "hoa_emails", "The send, once sent."),
      m2o("created_by", "directus_users", "Who made it."),
      dateCreated(),
    ],
  },
];

export const NEW_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  {
    collection: "hoa_units",
    fields: () => [
      json("address", "{ line1, line2, city, state, zip }. Written only by the app's server routes."),
      str("account_number", "The account number in the books it came from. Unique per community.", 60),
    ],
  },
  { collection: "hoa_members", fields: () => [str("import_ref", "<importId>:<line>:<slot> of the import that made the row.", 80)] },
  { collection: "hoa_organizations", fields: () => [json("payments_launch", "The go-live steps a person marks done. Written only by the app's server routes.")] },
];

// ── The run ──────────────────────────────────────────────────────────────────

export async function runOnboardingFields({ api, apply, log = console.log }: OnboardingOptions): Promise<OnboardingResult> {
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
  const touched = [...Object.keys(SHUT_FIELDS), ...SERVER_ONLY_COLLECTIONS];
  const rules = (
    await list(`/permissions?filter=${encodeURIComponent(JSON.stringify({ collection: { _in: touched } }))}&fields=id,policy,collection,action,fields&limit=-1`)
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
    // Every relation here is a uuid column: the target's key must be one.
    const id = fieldOf(collection, "id");
    if (id && id.type !== "uuid") problems.push(`${collection}.id is "${id.type}", expected "uuid"`);
  }
  for (const { collection, field } of NEW_CHOICES) {
    const current = fieldOf(collection, field);
    if (current && current.type !== "string") problems.push(`${collection}.${field} exists as "${current.type}", expected "string"`);
  }
  for (const r of rules.filter((r) => SERVER_ONLY_COLLECTIONS.includes(r.collection))) {
    problems.push(`${r.collection} is server-only but ${policyName(idOf(r.policy))} has ${r.action} on it (permission #${r.id})`);
  }
  if (problems.length) throw new Error(`Stopped, nothing written:\n  ${problems.join("\n  ")}`);

  // ── The new fields are route-written ───────────────────────────────────────
  // Before the fields exist, so a "*" rule never covers them.
  log("\n🔒 Permissions");
  for (const [collection, shut] of Object.entries(SHUT_FIELDS)) {
    const writes = rules.filter((r) => r.collection === collection && ["create", "update", "share"].includes(r.action));
    let found = 0;
    for (const r of writes) {
      const current: string[] = Array.isArray(r.fields) ? r.fields : r.fields ? String(r.fields).split(",") : [];
      const every = current.includes("*");
      if (!every && !current.some((f) => shut.includes(f))) continue;
      found++;
      const live = fieldRows.filter((f) => f.collection === collection).map((f) => String(f.field));
      // A "*" HOA Admin rule must not reopen what is already shut there.
      const also = every && policyName(idOf(r.policy)) === "HOA Admin" && r.action !== "share" ? (ADMIN_SHUT_FIELDS[collection]?.[r.action as "create" | "update"]?.shut ?? []) : [];
      const next = (every ? live : current).filter((f) => !shut.includes(f) && !also.includes(f));
      await change(`set ${policyName(idOf(r.policy))} ${r.action} on ${collection} (#${r.id}) to ${next.length} fields, without ${shut.join(", ")}`, () =>
        api(`/permissions/${r.id}`, { method: "PATCH", body: { fields: next } }),
      );
    }
    if (!found) skip(`${collection}: ${writes.length} write rule(s) checked, none grants ${shut.join(", ")}`);
  }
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
        const extra = [
          body.schema?.max_length === undefined ? "" : `max ${body.schema.max_length}`,
          body.schema?.is_nullable === false ? "not null" : "",
          body.schema?.default_value !== undefined ? `default ${body.schema.default_value}` : "",
          body.schema?.is_unique ? "unique" : "",
        ].filter(Boolean);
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

  // ── Choices, only where the list is closed ─────────────────────────────────
  log("\n📁 Choices");
  for (const { collection, field, choice } of NEW_CHOICES) {
    const name = `${collection}.${field}`;
    const current = fieldOf(collection, field);
    const have: Array<{ value: string; text: string }> = current?.meta?.options?.choices ?? [];
    if (!current) skip(`${name} is not a field: no ${choice.value} choice needed`);
    else if (!have.length || current.meta.options.allowOther) skip(`${name} is not a closed choice list: nothing to add`);
    else if (have.some((c) => c.value === choice.value)) skip(`${name} has ${choice.value}`);
    else {
      await change(`add choice ${choice.value} ("${choice.text}") to ${name} (was ${have.map((c) => c.value).join(", ")})`, () =>
        api(`/fields/${collection}/${field}`, { method: "PATCH", body: { meta: { options: { ...current.meta.options, choices: [...have, choice] } } } }),
      );
    }
  }

  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });
  return { changes };
}
