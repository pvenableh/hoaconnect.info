/**
 * The past-books worksheet's one schema change (package PB.1,
 * docs/spec-past-books.md §12). The command is scripts/add-past-books.ts; this
 * is the work, taking the Directus client as an argument so tests run it
 * against a fake one.
 *
 * Idempotent: every step reads what is there first and skips what exists. A dry
 * run makes GET requests only. Nothing is written if an existing field has a
 * different type, something a relation needs is missing, or a policy already
 * names a server-only collection.
 *
 * The six new collections are server token only: no permission row is made.
 * The three new `bank_transactions` fields are written by the worksheet's
 * routes only, so no non-admin create, update or share rule may grant them
 * (core/shared/roles/admin-shut-fields.ts).
 */
import { EXPENSE_CATEGORIES } from "../../core/shared/finance/categories";
import { ADMIN_SHUT_FIELDS } from "../../core/shared/roles/admin-shut-fields";

export interface PastBooksApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface PastBooksOptions {
  api: PastBooksApi;
  apply: boolean;
  log?: (line: string) => void;
}

export const SERVER_ONLY_COLLECTIONS: readonly string[] = [
  "bank_statement_imports",
  "bank_row_lines",
  "past_years",
  "past_reference_rows",
  "past_year_notes",
  "past_rates",
];

/** New on `bank_transactions`; only the server's routes write them. */
export const SHUT_BANK_FIELDS: readonly string[] = ["source", "statement_import", "running_balance"];

/** `bank_accounts.status` gains this choice (spec §2.2). */
export const STATEMENTS_CHOICE = { value: "statements", text: "From uploaded statements" };

// ── Field shapes ─────────────────────────────────────────────────────────────

type Choice = { value: string; text: string };
type Pairs = ReadonlyArray<readonly [string, string]>;
const choiceList = (pairs: Pairs): Choice[] => pairs.map(([value, text]) => ({ value, text }));

interface FieldSpec {
  field: string;
  type: string;
  schema?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  relation?: { to: string; onDelete: "SET NULL" | "CASCADE" };
}

const required = (on: boolean) => (on ? { required: true } : {});

const str = (field: string, note: string, max = 255, extra: { required?: boolean; unique?: boolean } = {}): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: !extra.required, max_length: max, ...(extra.unique ? { is_unique: true } : {}) },
  meta: { interface: "input", width: "half", note, ...required(!!extra.required) },
});
const longText = (field: string, note: string): FieldSpec => ({
  field,
  type: "text",
  schema: { is_nullable: true },
  meta: { interface: "input-multiline", width: "full", note },
});
/** `decimal(12,2)`, as `bank_transactions.amount`. With a default it is not null. */
const money = (field: string, note: string, extra: { required?: boolean; default?: number } = {}): FieldSpec => ({
  field,
  type: "decimal",
  schema: {
    is_nullable: !extra.required && extra.default === undefined,
    numeric_precision: 12,
    numeric_scale: 2,
    ...(extra.default === undefined ? {} : { default_value: extra.default }),
  },
  meta: { interface: "input", width: "half", note, ...required(!!extra.required) },
});
const integer = (field: string, note: string, isRequired = false): FieldSpec => ({
  field,
  type: "integer",
  schema: { is_nullable: !isRequired },
  meta: { interface: "input", width: "half", note, ...required(isRequired) },
});
const date = (field: string, note: string): FieldSpec => ({ field, type: "date", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note } });
const stamp = (field: string, note: string): FieldSpec => ({ field, type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note } });
const flag = (field: string, note: string): FieldSpec => ({
  field,
  type: "boolean",
  schema: { is_nullable: false, default_value: false },
  meta: { interface: "boolean", special: ["cast-boolean"], width: "half", note },
});
const json = (field: string, note: string): FieldSpec => ({
  field,
  type: "json",
  schema: { is_nullable: true },
  meta: { interface: "input-code", options: { language: "json" }, special: ["cast-json"], width: "full", note },
});
/** A dropdown. With a default it is not null. */
const pick = (field: string, note: string, pairs: Pairs, extra: { default?: string } = {}): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: extra.default === undefined, ...(extra.default === undefined ? {} : { default_value: extra.default }) },
  meta: { interface: "select-dropdown", display: "labels", width: "half", note, options: { choices: choiceList(pairs) } },
});
const m2o = (field: string, to: string, note: string, onDelete: "SET NULL" | "CASCADE" = "SET NULL", isRequired = false): FieldSpec => ({
  field,
  type: "uuid",
  schema: { is_nullable: !isRequired },
  meta: {
    interface: to === "directus_files" ? "file" : "select-dropdown-m2o",
    special: [to === "directus_files" ? "file" : "m2o"],
    display: to === "directus_users" ? "user" : "related-values",
    width: "half",
    note,
    ...required(isRequired),
  },
  relation: { to, onDelete },
});
const organization = () => m2o("organization", "hoa_organizations", "The community.", "CASCADE", true);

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

// ── Choices ──────────────────────────────────────────────────────────────────

/** Spec §4.2. */
const LINE_KINDS: Pairs = [
  ["owner_payment", "Owner payment"],
  ["paid_ahead", "Paid ahead"],
  ["expense", "Expense"],
  ["transfer", "Transfer"],
  ["bank_interest", "Bank interest"],
  ["other_income", "Other income"],
  ["bank_fee", "Bank fee"],
  ["owner_refund", "Refund to an owner"],
  ["not_ours", "Not ours"],
  ["unexplained", "Not explained yet"],
];

/** Spec §5: the worksheet's income keys, then the expense categories. */
const LINE_CATEGORIES: Pairs = [
  ["dues", "Dues"],
  ["assessment", "Assessments"],
  ["late_fee", "Late fees"],
  ["bank_interest", "Interest earned"],
  ["other_income", "Other income"],
  ...EXPENSE_CATEGORIES.map((c) => [c.key, c.label] as const),
];

// ── What is made ─────────────────────────────────────────────────────────────

export const NEW_COLLECTIONS: ReadonlyArray<{ collection: string; icon: string; note: string; fields: () => FieldSpec[] }> = [
  {
    collection: "bank_statement_imports",
    icon: "upload_file",
    note: "One uploaded bank statement (spec-past-books §2). Server token only.",
    fields: () => [
      organization(),
      m2o("account", "bank_accounts", "The account the statement is of.", "CASCADE", true),
      pick("format", "The file's format.", [["csv", "CSV"], ["ofx", "OFX or QFX"], ["pdf", "PDF"]]),
      date("period_start", "First day of the statement."),
      date("period_end", "Last day of the statement."),
      money("opening_balance", "The statement's balance before its first row."),
      money("closing_balance", "The statement's balance after its last row."),
      integer("row_count", "Rows written."),
      integer("already_here", "Rows not written as duplicates."),
      flag("adds_up", "Opening plus the rows equals closing."),
      money("gap", "What it is out by.", { default: 0 }),
      m2o("file", "directus_files", "The statement as uploaded."),
      m2o("report", "hoa_financial_reports", "The statement filed under Financial reports."),
      json("column_map", "Which CSV column is which, offered again next time."),
      pick("state", "Where it is.", [["draft", "Draft"], ["imported", "Imported"], ["removed", "Removed"]], { default: "draft" }),
      // Unique per community: one string carries both.
      str("client_key", "Replay key, <organization>:<clientKey>.", 255, { unique: true }),
      longText("removed_reason", "Why it was removed."),
      ...authorFields(),
    ],
  },
  {
    collection: "bank_row_lines",
    icon: "splitscreen",
    note: "What a bank row is, in parts that add to it (spec-past-books §4). Server token only.",
    fields: () => [
      organization(),
      m2o("row", "bank_transactions", "The bank row.", "CASCADE", true),
      m2o("past_year", "past_years", "The worksheet year, for reads by year."),
      integer("position", "Order within the row."),
      money("amount", "Signed, as the row.", { required: true }),
      pick("kind", "What the line is.", LINE_KINDS),
      m2o("unit", "hoa_units", "The home."),
      m2o("member", "hoa_members", "The person."),
      m2o("fund", "finance_funds", "The fund."),
      pick("category", "An income key or an expense category key.", LINE_CATEGORIES),
      json("for_months", "[{ month: \"YYYY-MM\", cents }]"),
      pick("months_by", "Who chose the months.", [["rule", "Rule"], ["person", "Person"], ["assistant", "Assistant"]]),
      m2o("vendor", "hoa_vendors", "The vendor paid."),
      m2o("other_row", "bank_transactions", "The other half of a transfer."),
      str("note", "A person's note.", 500),
      pick("suggested_from", "Where a suggestion came from.", [
        ["assistant", "Assistant"],
        ["same_payee", "Same payee"],
        ["dues_amount", "Dues amount"],
        ["pairing", "Pairing"],
        ["split_rule", "Split rule"],
      ]),
      longText("suggested_reason", "Why it was suggested."),
      m2o("confirmed_by", "directus_users", "Who confirmed it. Empty: a suggestion, counted nowhere."),
      stamp("confirmed_at", "When it was confirmed."),
      ...authorFields(),
    ],
  },
  {
    collection: "past_years",
    icon: "history",
    note: "One fiscal year before the books start (spec-past-books §8.4). Server token only.",
    fields: () => [
      organization(),
      integer("year", "The year the fiscal year ends in.", true),
      str("scope_key", "\"<organization>:<year>\": one per community and year.", 100, { required: true, unique: true }),
      pick("source", "Where the year's money comes from.", [["statements", "Bank statements"], ["reference_ledger", "Reference ledger"]], { default: "statements" }),
      pick("state", "Working until closed.", [["working", "Working"], ["closed", "Closed"]], { default: "working" }),
      json("opening_owed", "Per home, cents owed on the first day."),
      json("opening_funds", "Per fund, cents held on the first day. Typed, not from statements."),
      json("overrides", "Per home and month, the owed total (null: owes nothing)."),
      json("old_records", "The old treasurer's totals, for comparison only (§8.1)."),
      stamp("closed_at", "When it was closed."),
      m2o("closed_by", "directus_users", "Who closed it."),
      longText("reopened_reason", "Why it was reopened."),
      stamp("shared_at", "When owners were shown it."),
      m2o("shared_by", "directus_users", "Who shared it."),
      stamp("unshared_at", "When sharing was taken back."),
      // Added to a live community by scripts/add-shared-through.ts.
      str("shared_through", "The last month owners see, YYYY-MM. Empty on a shared year: all of it.", 7),
      ...authorFields(),
    ],
  },
  {
    collection: "past_reference_rows",
    icon: "table_rows",
    note: "Rows of an old ledger, for Earlier history only (spec-past-books §8.4). Server token only.",
    fields: () => [
      organization(),
      integer("year", "The fiscal year."),
      m2o("unit", "hoa_units", "The home."),
      date("date", "The old ledger's date."),
      str("description", "The old ledger's words.", 500),
      money("charged", "Charged."),
      money("paid", "Paid."),
      str("import_key", "The upload it came from, to remove one load whole."),
      ...authorFields(),
    ],
  },
  {
    collection: "past_year_notes",
    icon: "rate_review",
    note: "An owner's \"Something Looks Wrong\" on a shared year. Server token only.",
    fields: () => [
      organization(),
      integer("year", "The fiscal year."),
      m2o("unit", "hoa_units", "The home."),
      m2o("member", "hoa_members", "Who wrote it."),
      longText("note", "What looks wrong."),
      m2o("file", "directus_files", "Their proof."),
      pick("state", "Open until answered.", [["open", "Open"], ["answered", "Answered"]], { default: "open" }),
      longText("answer", "The answer."),
      m2o("answered_by", "directus_users", "Who answered."),
      stamp("answered_at", "When it was answered."),
      ...authorFields(),
    ],
  },
  {
    collection: "past_rates",
    icon: "price_change",
    note: "What each home owed before the books start (spec-past-books §6.1). Server token only.",
    fields: () => [
      organization(),
      str("from_month", "YYYY-MM.", 7, { required: true }),
      pick("stream", "A later rate replaces an earlier one of its own stream.", [["dues", "Dues"], ["assessment", "Assessment"]], { default: "dues" }),
      pick("scope", "Which homes.", [["all", "All homes"], ["group", "Some homes"], ["unit", "One home"]]),
      json("units", "Unit ids."),
      pick("method", "How it is split.", [["equal", "Equal"], ["unit_rate", "Unit rate"], ["percent_interest", "Percent interest"]]),
      money("amount", "The amount."),
      json("unit_amounts", "Per home, where they differ."),
      pick("frequency", "How often.", [["monthly", "Monthly"], ["quarterly", "Quarterly"], ["yearly", "Yearly"], ["once", "Once"]]),
      date("due_date", "For a once-only charge."),
      str("title", "What it was."),
      json("fund_lines", "[{ fundId, cents?, bps? }]"),
      pick("basis", "From a record, or suggested from payments.", [["record", "Record"], ["from_payments", "From payments"]]),
      m2o("document", "directus_files", "The minutes or notice."),
      ...authorFields(),
    ],
  },
];

export const NEW_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  {
    collection: "bank_transactions",
    fields: () => [
      pick("source", "The bank feed, or an uploaded statement. Written only by the app's server routes.", [["plaid", "Bank feed"], ["upload", "Uploaded statement"]], { default: "plaid" }),
      m2o("statement_import", "bank_statement_imports", "The upload it came from."),
      money("running_balance", "The statement's balance after the row."),
    ],
  },
  {
    collection: "opening_adjustments",
    fields: () => [
      m2o("past_year", "past_years", "The worksheet year it came from."),
      json("worksheet_snapshot", "The worksheet's figures when it was asked for."),
    ],
  },
];

// ── The run ──────────────────────────────────────────────────────────────────

export interface PastBooksResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export async function runPastBooksFields({ api, apply, log = console.log }: PastBooksOptions): Promise<PastBooksResult> {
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
  const policyName = (id: string | null) => policies.find((p) => p.id === id)?.name ?? id ?? "public";
  const rules = (
    await list(
      `/permissions?filter=${encodeURIComponent(
        JSON.stringify({ collection: { _in: ["bank_transactions", ...SERVER_ONLY_COLLECTIONS] } })
      )}&fields=id,policy,collection,action,fields&limit=-1`
    )
  ).filter((r) => !policies.find((p) => p.id === idOf(r.policy))?.admin_access);

  const all = [...NEW_COLLECTIONS, ...NEW_FIELDS];
  const problems: string[] = [];
  const made = new Set(NEW_COLLECTIONS.map((c) => c.collection));
  const needed = new Set<string>(NEW_FIELDS.map((g) => g.collection));
  for (const group of all) {
    for (const spec of group.fields()) {
      const current = fieldOf(group.collection, spec.field);
      if (current && current.type !== spec.type) {
        problems.push(`${group.collection}.${spec.field} exists as "${current.type}", expected "${spec.type}"`);
      }
      if (spec.relation && !made.has(spec.relation.to)) needed.add(spec.relation.to);
    }
  }
  for (const collection of needed) {
    if (!collections.has(collection) && !collection.startsWith("directus_")) problems.push(`${collection} does not exist`);
    // Every relation here is a uuid column: the target's key must be one.
    const id = fieldOf(collection, "id");
    if (id && id.type !== "uuid") problems.push(`${collection}.id is "${id.type}", expected "uuid"`);
  }
  for (const r of rules.filter((r) => SERVER_ONLY_COLLECTIONS.includes(r.collection))) {
    problems.push(`${r.collection} is server-only but ${policyName(idOf(r.policy))} has ${r.action} on it (permission #${r.id})`);
  }
  const status = fieldOf("bank_accounts", "status");
  if (!status) problems.push("bank_accounts.status does not exist");
  else if (status.type !== "string") problems.push(`bank_accounts.status exists as "${status.type}", expected "string"`);
  if (problems.length) throw new Error(`Stopped, nothing written:\n  ${problems.join("\n  ")}`);

  // ── The new bank fields are route-written ──────────────────────────────────
  // Before the fields exist, so a "*" rule never covers them.
  log(`\n🔒 Permissions: no non-admin write on bank_transactions ${SHUT_BANK_FIELDS.join(", ")}`);
  const writes = rules.filter((r) => r.collection === "bank_transactions" && ["create", "update", "share"].includes(r.action));
  let shut = 0;
  for (const r of writes) {
    const current: string[] = Array.isArray(r.fields) ? r.fields : r.fields ? String(r.fields).split(",") : [];
    const every = current.includes("*");
    if (!every && !current.some((f) => SHUT_BANK_FIELDS.includes(f))) continue;
    shut++;
    const live = fieldRows.filter((f) => f.collection === "bank_transactions").map((f) => String(f.field));
    // A "*" HOA Admin rule must not reopen what is already shut there (payout).
    const also =
      every && policyName(idOf(r.policy)) === "HOA Admin" && r.action !== "share" ? ADMIN_SHUT_FIELDS.bank_transactions![r.action as "create" | "update"]!.shut : [];
    const next = (every ? live : current).filter((f) => !SHUT_BANK_FIELDS.includes(f) && !also.includes(f));
    await change(`set ${policyName(idOf(r.policy))} ${r.action} on bank_transactions (#${r.id}) to ${next.length} fields, without them`, () =>
      api(`/permissions/${r.id}`, { method: "PATCH", body: { fields: next } })
    );
  }
  if (!shut) skip(`${writes.length} write rule(s) checked: none grants them`);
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
        })
      );
    }
  }

  // Fields after every new collection exists: they point at each other.
  for (const group of all) {
    log(`\n📁 ${group.collection}`);
    for (const { relation, ...body } of group.fields()) {
      const name = `${group.collection}.${body.field}`;
      if (fieldOf(group.collection, body.field)) skip(`${name} exists`);
      else {
        const extra = [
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
        })
      );
    }
  }

  // ── bank_accounts.status gains "statements" ────────────────────────────────
  log("\n📁 Choices");
  const have: Choice[] = status.meta?.options?.choices ?? [];
  if (have.some((c) => c.value === STATEMENTS_CHOICE.value)) skip("bank_accounts.status has statements");
  else {
    await change(`add choice statements ("${STATEMENTS_CHOICE.text}") to bank_accounts.status (was ${have.map((c) => c.value).join(", ") || "none"})`, () =>
      api("/fields/bank_accounts/status", {
        method: "PATCH",
        body: { meta: { options: { ...(status.meta?.options ?? {}), choices: [...have, STATEMENTS_CHOICE] } } },
      })
    );
  }

  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });
  return { changes };
}
