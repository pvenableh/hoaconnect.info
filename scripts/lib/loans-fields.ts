/**
 * The schema change for loan tracking (docs/plan-loan-tracking.md §3, LN.1).
 * The command is scripts/add-loans.ts; this is the work, taking the Directus
 * client as an argument so tests run it against a fake one.
 *
 *   hoa_loans (new)         One debt to one lender, for one fund.
 *   hoa_loan_terms (new)    What changes, one row per change.
 *   hoa_loan_entries (new)  What happened, when no past bank row says it.
 *   hoa_loan_files (new)    The documents.
 *   bank_row_lines.loan, ledger_lines.loan (new fields), and new choices on
 *   bank_row_lines.kind, bank_transactions.match_kind and the three category
 *   fields. No row that exists is changed.
 *
 * Idempotent: every step reads what is there first and skips what exists. A dry
 * run makes GET requests only. Nothing is written if a field is there as
 * another type, a relation's target or a field to extend is missing, or a
 * policy already names a new collection. The four collections carry
 * `organization` and are server token only: no permission row is made or changed.
 */

export interface LoansApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface LoansOptions {
  api: LoansApi;
  apply: boolean;
  log?: (line: string) => void;
}

export interface LoansResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export const SERVER_ONLY_COLLECTIONS: readonly string[] = ["hoa_loans", "hoa_loan_terms", "hoa_loan_entries", "hoa_loan_files"];

// ── Field shapes ─────────────────────────────────────────────────────────────

type OnDelete = "SET NULL" | "CASCADE" | "RESTRICT";
type Pairs = ReadonlyArray<readonly [string, string]>;

interface FieldSpec {
  field: string;
  type: string;
  schema?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  relation?: { to: string; onDelete: OnDelete };
}

const required = (on: boolean) => (on ? { required: true } : {});
const text = (field: string, note: string, max: number, isRequired = false): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: !isRequired, max_length: max },
  meta: { interface: "input", width: "half", note, ...required(isRequired) },
});
const unique = (field: string, note: string): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: true, max_length: 80, is_unique: true },
  meta: { interface: "input", width: "half", note },
});
const longText = (field: string, note: string): FieldSpec => ({ field, type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", width: "full", note } });
const decimal = (field: string, note: string, precision: number, scale: number, isRequired = false): FieldSpec => ({
  field,
  type: "decimal",
  schema: { is_nullable: !isRequired, numeric_precision: precision, numeric_scale: scale },
  meta: { interface: "input", width: "half", note, ...required(isRequired) },
});
const money = (field: string, note: string) => decimal(field, note, 12, 2);
const date = (field: string, note: string, isRequired = false): FieldSpec => ({
  field,
  type: "date",
  schema: { is_nullable: !isRequired },
  meta: { interface: "datetime", width: "half", note, ...required(isRequired) },
});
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
const choiceList = (pairs: Pairs) => pairs.map(([value, label]) => ({ value, text: label }));
/** A dropdown, never empty: it has a default, or is required. */
const pick = (field: string, note: string, pairs: Pairs, fallback?: string): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: false, ...(fallback === undefined ? {} : { default_value: fallback }) },
  meta: { interface: "select-dropdown", display: "labels", width: "half", note, options: { choices: choiceList(pairs) }, ...required(fallback === undefined) },
});
const m2o = (field: string, to: string, note: string, onDelete: OnDelete = "SET NULL", isRequired = false): FieldSpec => ({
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
    collection: "hoa_loans",
    icon: "account_balance",
    note: "A bank loan: what does not change (docs/plan-loan-tracking.md §3.1). Server token only.",
    fields: () => [
      organization(),
      text("title", "The loan's name.", 200, true),
      longText("purpose", "What it paid for. Owners read this."),
      m2o("lender", "hoa_vendors", "The lender."),
      text("loan_mask", "Last four of the loan number. Never the whole number.", 4),
      m2o("fund", "finance_funds", "Whose loan it is. Empty reads as Operating."),
      money("credit_limit", "The most that can be drawn."),
      date("draw_until", "Last day to draw."),
      date("start_date", "Day of closing.", true),
      money("opening_owed", "What the lender said was owed, for a loan older than the records."),
      date("opening_owed_on", "The day of that figure."),
      m2o("pay_from", "bank_accounts", "The account payments leave from."),
      flag("autopay_required", "Automatic payment is promised."),
      money("deposit_required", "The least to keep at the lender."),
      json("deposit_accounts", "Ids of the accounts that count toward it."),
      text("deposit_note", "How the lender measures it.", 500),
      text("rate_if_broken", "What happens when a promise is broken, in the lender's words.", 500),
      longText("early_note", "The rules on paying early."),
      flag("assessments_pledged", "Assessments are promised to the bank."),
      flag("owner_visible", "Owners can see this loan."),
      pick("status", "Never deleted once it has entries.", [["active", "Active"], ["paid_off", "Paid off"], ["removed", "Removed"]], "active"),
      unique("client_key", "A double press makes one loan."),
      ...authorFields(),
    ],
  },
  {
    collection: "hoa_loan_terms",
    icon: "percent",
    note: "A loan's terms from a day on, one row per change (docs/plan-loan-tracking.md §3.2). Server token only.",
    fields: () => [
      organization(),
      m2o("loan", "hoa_loans", "The loan.", "CASCADE", true),
      date("from_date", "The day these terms begin.", true),
      decimal("rate", "Yearly percent.", 7, 4, true),
      pick("pays", "What is paid; none when nothing is due yet.", [["interest_only", "Interest only"], ["equal", "Equal payments"], ["none", "Nothing yet"]]),
      money("payment", "The equal payment, as the lender set it."),
      date("first_due", "First payment under these terms. Its day of the month repeats."),
      date("last_due", "Last payment under these terms."),
      money("final_payment", "A large last payment, when there is one."),
      pick("day_count", "How the lender works out interest.", [["month", "A twelfth of the year each month"], ["actual_360", "Actual days over 360"], ["actual_365", "Actual days over 365"]], "month"),
      json("schedule", "The lender's own list: [{ due, interest, principal }] in cents."),
      pick("reason", "Why there is a new row.", [["start", "Start"], ["rate_change", "Rate change"], ["new_stage", "New stage"], ["early_paydown", "Early paydown"], ["other", "Other"]]),
      ...authorFields(),
    ],
  },
  {
    collection: "hoa_loan_entries",
    icon: "receipt_long",
    note: "What happened on a loan, when no past bank row says it (docs/plan-loan-tracking.md §3.3). Server token only.",
    fields: () => [
      organization(),
      m2o("loan", "hoa_loans", "The loan.", "CASCADE", true),
      date("date", "The day.", true),
      pick("kind", "What happened.", [["draw", "Draw"], ["payment", "Payment"], ["early_paydown", "Early paydown"], ["added", "Added by the lender"], ["statement", "Lender statement"]]),
      money("principal", "Principal."),
      money("interest", "Interest."),
      money("fee", "Fee."),
      money("lender_owed", "What the lender says is owed. Statement only."),
      money("lender_interest_ytd", "Interest paid this year, as printed. Statement only."),
      { ...m2o("bank_row", "bank_transactions", "The feed row it is, after the books start."), schema: { is_nullable: true, is_unique: true } },
      m2o("bank_account", "bank_accounts", "Where the money moved."),
      m2o("interest_expense", "payment_expenses", "The interest spending this entry made."),
      m2o("fee_expense", "payment_expenses", "The fee spending this entry made."),
      m2o("direct_expense", "payment_expenses", "A bill the lender paid straight to a contractor."),
      text("note", "A note.", 500),
      stamp("voided_at", "When it was undone."),
      m2o("voided_by", "directus_users", "Who undid it."),
      text("void_reason", "Why it was undone.", 500),
      unique("client_key", "A double press makes one entry."),
      ...authorFields(),
    ],
  },
  {
    collection: "hoa_loan_files",
    icon: "attach_file",
    note: "A loan's documents (docs/plan-loan-tracking.md §3.4). Server token only.",
    fields: () => [
      organization(),
      m2o("loan", "hoa_loans", "The loan.", "CASCADE", true),
      m2o("entry", "hoa_loan_entries", "The lender statement entry it backs, if any."),
      m2o("file", "directus_files", "The private file.", "RESTRICT", true),
      pick("kind", "What it is.", [["agreement", "Agreement"], ["change", "Change to the agreement"], ["statement", "Statement"], ["schedule", "Payment schedule"], ["board_vote", "Board vote"], ["other", "Other"]]),
      text("title", "Its name.", 200),
      date("dated", "The date on it."),
      ...authorFields(),
    ],
  },
];

/** New fields on collections that are already there. */
export const NEW_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  { collection: "bank_row_lines", fields: () => [m2o("loan", "hoa_loans", "The loan this line belongs to: draw, principal, interest or fee.")] },
  { collection: "ledger_lines", fields: () => [m2o("loan", "hoa_loans", "The loan a 2300 line is for.")] },
];

/** Choices added to lists that are already there; nothing is taken out. */
export const NEW_CHOICES: ReadonlyArray<{ collection: string; field: string; choices: Pairs }> = [
  { collection: "bank_row_lines", field: "kind", choices: [["loan_draw", "Loan draw"], ["loan_principal", "Loan principal"]] },
  { collection: "bank_transactions", field: "match_kind", choices: [["loan", "Loan"]] },
  { collection: "bank_row_lines", field: "category", choices: [["loan_interest", "Loan interest"]] },
  { collection: "payment_expenses", field: "category", choices: [["loan_interest", "Loan interest"]] },
  { collection: "hoa_vendors", field: "default_category", choices: [["loan_interest", "Loan interest"]] },
];

// ── The run ──────────────────────────────────────────────────────────────────

export async function runLoanFields({ api, apply, log = console.log }: LoansOptions): Promise<LoansResult> {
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
  for (const { collection, field } of NEW_CHOICES) {
    const current = fieldOf(collection, field);
    if (!current) problems.push(`${collection}.${field} does not exist`);
    else if (current.type !== "string") problems.push(`${collection}.${field} exists as "${current.type}", expected "string"`);
    else if (!current.meta?.options?.choices?.length) problems.push(`${collection}.${field} has no list of choices to add to`);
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

  log("\n📁 Choices");
  for (const { collection, field, choices } of NEW_CHOICES) {
    const name = `${collection}.${field}`;
    const options = fieldOf(collection, field).meta.options;
    const have: Array<{ value: string; text: string }> = options.choices;
    const add = choiceList(choices).filter((c) => !have.some((h) => h.value === c.value));
    if (!add.length) {
      skip(`${name} has ${choices.map(([value]) => value).join(", ")}`);
      continue;
    }
    await change(`add choice ${add.map((c) => `${c.value} ("${c.text}")`).join(", ")} to ${name} (was ${have.map((c) => c.value).join(", ")})`, () =>
      api(`/fields/${collection}/${field}`, { method: "PATCH", body: { meta: { options: { ...options, choices: [...have, ...add] } } } }),
    );
  }

  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });
  return { changes };
}
