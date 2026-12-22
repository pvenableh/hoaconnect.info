/**
 * The fund ledger's one schema change (package L.0 of docs/plan-fund-ledger.md;
 * collections in docs/spec-fund-ledger.md §2 and docs/spec-month-close.md §8, §10).
 * The command is scripts/add-fund-ledger.ts; this is the work, taking the
 * Directus client as an argument so tests run it against a fake one.
 *
 * Only ADDS: ten new collections, two new choices on `money_approvals.kind`.
 * Idempotent: every step reads what is there first and skips what exists. A dry
 * run makes GET requests only. Nothing is written if an existing field has
 * another type, a relation target is missing or has no uuid key, or any
 * non-admin policy already has a permission row on a new collection.
 *
 * Permissions (spec-fund-ledger §9): NO permission row is made, for any new
 * collection. No role can create, read, update or delete them; only the app's
 * own server token reads and writes (the ledger collections; the oversight and
 * rules tables go through app routes that check the caller). Nothing here
 * touches a row of any existing collection.
 */

export interface FundLedgerApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface FundLedgerOptions {
  api: FundLedgerApi;
  apply: boolean;
  log?: (line: string) => void;
}

/** Server token only: no permission row, now or ever (ledger §9, close §8). */
export const SERVER_ONLY_COLLECTIONS: readonly string[] = [
  "ledger_entries",
  "ledger_lines",
  "ledger_account_labels",
  "ledger_rebuilds",
  "ledger_periods",
  "ledger_bank_checks",
  "ledger_years",
  "oversight_groups",
  "oversight_group_members",
  "oversight_grants",
  "jurisdiction_rules",
];

/** `money_approvals.kind` gains these (month-close §8, "Options added"). */
export const APPROVAL_KIND_CHOICES = [
  { value: "adjust", text: "Adjusting entry" },
  { value: "reopen", text: "Reopen a month" },
];

// ── Field shapes ─────────────────────────────────────────────────────────────

type Choice = { value: string; text: string };
type Pairs = ReadonlyArray<readonly [string, string]>;
const choiceList = (pairs: Pairs): Choice[] => pairs.map(([value, text]) => ({ value, text }));

export interface FieldSpec {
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
const integer = (field: string, note: string, isRequired = false): FieldSpec => ({
  field,
  type: "integer",
  schema: { is_nullable: !isRequired },
  meta: { interface: "input", width: "half", note, ...required(isRequired) },
});
/** Whole cents, signed. */
const cents = (field: string, note: string, isRequired = false): FieldSpec => ({
  field,
  type: "bigInteger",
  schema: { is_nullable: !isRequired },
  meta: { interface: "input", width: "half", note, ...required(isRequired) },
});
const date = (field: string, note: string, isRequired = false): FieldSpec => ({
  field,
  type: "date",
  schema: { is_nullable: !isRequired },
  meta: { interface: "datetime", width: "half", note, ...required(isRequired) },
});
const stamp = (field: string, note: string): FieldSpec => ({ field, type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note } });
const createdAt = (field = "created_at"): FieldSpec => ({
  field,
  type: "timestamp",
  schema: { is_nullable: true },
  meta: { special: ["date-created"], interface: "datetime", readonly: true, width: "half", note: "When it was written." },
});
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
const pick = (field: string, note: string, pairs: Pairs, extra: { default?: string; required?: boolean } = {}): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: extra.default === undefined && !extra.required, ...(extra.default === undefined ? {} : { default_value: extra.default }) },
  meta: { interface: "select-dropdown", display: "labels", width: "half", note, options: { choices: choiceList(pairs) }, ...required(!!extra.required) },
});
const m2o = (field: string, to: string, note: string, onDelete: "SET NULL" | "CASCADE" = "SET NULL", isRequired = false): FieldSpec => ({
  field,
  type: "uuid",
  schema: { is_nullable: !isRequired },
  meta: {
    interface: "select-dropdown-m2o",
    special: ["m2o"],
    display: to === "directus_users" ? "user" : "related-values",
    width: "half",
    note,
    ...required(isRequired),
  },
  relation: { to, onDelete },
});
// Same convention as every other community collection (past_years etc.): CASCADE on `organization`.
const organization = () => m2o("organization", "hoa_organizations", "The community.", "CASCADE", true);

// ── Choices ──────────────────────────────────────────────────────────────────

const ENTRY_KINDS: Pairs = [
  ["event", "Event"],
  ["reversal", "Reversal"],
  ["opening", "Opening"],
  ["adjusting", "Adjusting"],
  ["closing", "Closing"],
];
const MADE_BY: Pairs = [
  ["app", "The app"],
  ["rebuild", "A rebuild"],
  ["accountant", "The accountant"],
  ["board", "The board"],
];
const GRANTS: Pairs = [
  ["books_view", "See the books"],
  ["month_check", "Check a month"],
  ["month_signoff", "Sign off a month"],
  ["adjust_approve", "Approve adjusting entries"],
  ["transfer_approve", "Approve transfers"],
];

// ── What is made ─────────────────────────────────────────────────────────────

export const NEW_COLLECTIONS: ReadonlyArray<{ collection: string; icon: string; note: string; fields: () => FieldSpec[] }> = [
  {
    collection: "ledger_entries",
    icon: "balance",
    note: "One balanced entry per money event (spec-fund-ledger §2). Written only by the app's server token; never edited.",
    fields: () => [
      organization(),
      date("entry_date", "Community-local day.", true),
      str("period", "YYYY-MM of entry_date.", 7, { required: true }),
      pick("kind", "What sort of entry.", ENTRY_KINDS, { required: true }),
      str("rule", "The posting rule, L1 to L37.", 8, { required: true }),
      integer("rules_version", "The posting table's version.", true),
      str("source_collection", "The source row's collection; empty for adjusting and closing."),
      str("source_id", "The source row's id.", 100),
      // One string carries organization and rule (ledger G6), so it is unique alone.
      str("source_key", "Replay key: <organization>:<rule>:<source_collection>:<source_id>[:<part>].", 300, { required: true, unique: true }),
      m2o("reverses", "ledger_entries", "The entry this reverses."),
      str("corrects_period", "YYYY-MM the entry belongs to when that month is signed off.", 7),
      str("memo", "Short, plain; no contact details.", 500),
      pick("made_by", "Who made it.", MADE_BY, { required: true }),
      m2o("approval", "money_approvals", "The second person's approval, where one was needed."),
      m2o("author", "directus_users", "The person behind an adjusting entry; empty for app entries."),
      createdAt(),
    ],
  },
  {
    collection: "ledger_lines",
    icon: "list",
    note: "A line of an entry: account, fund, signed cents (spec-fund-ledger §2). Server token only; never edited.",
    fields: () => [
      m2o("entry", "ledger_entries", "The entry.", "CASCADE", true),
      organization(),
      date("entry_date", "From the entry."),
      str("period", "From the entry.", 7),
      integer("line_no", "Order within the entry."),
      m2o("fund", "finance_funds", "The fund; never empty.", "SET NULL", true),
      str("account", "Chart code, e.g. 1100.", 8, { required: true }),
      cents("amount_cents", "Signed whole cents; debit positive.", true),
      m2o("bank_account", "bank_accounts", "Required on 1000 lines."),
      m2o("counter_fund", "finance_funds", "Required on 1200, 1210, 2200, 2210."),
      m2o("charge", "payment_requests", "Required on 1100 lines."),
      m2o("member", "hoa_members", "Required on 1100 and 2100 lines."),
      m2o("unit", "hoa_units", "From the charge."),
    ],
  },
  {
    collection: "ledger_account_labels",
    icon: "label",
    note: "An accountant's own names for chart lines (spec-fund-ledger §2). Keys never change.",
    fields: () => [
      organization(),
      str("account", "Chart code.", 8, { required: true }),
      str("label", "The accountant's name for the line.", 120, { required: true }),
      str("group_label", "Their grouping.", 120),
      integer("sort", "Order in reports."),
    ],
  },
  {
    collection: "ledger_rebuilds",
    icon: "restore",
    note: "One row per rebuild run (spec-fund-ledger §8). Server token only.",
    fields: () => [
      organization(),
      stamp("started_at", "When it started."),
      stamp("finished_at", "When it finished."),
      integer("rules_version", "The version it rebuilt to."),
      flag("dry_run", "Nothing written."),
      integer("entries_removed", "Entries removed in open months."),
      integer("entries_written", "Entries written."),
      json("refused", "Months it would have changed but could not."),
      str("result", "How it ended.", 255),
    ],
  },
  {
    collection: "ledger_periods",
    icon: "event_available",
    note: "A month's state: open, checked, signed off (spec-month-close §8). Server token only.",
    fields: () => [
      organization(),
      str("period", "YYYY-MM.", 7, { required: true }),
      str("scope_key", "<organization>:<period>: one per community and month.", 100, { required: true, unique: true }),
      pick("state", "Where the month is.", [["open", "Open"], ["checked", "Checked"], ["signed_off", "Signed off"]], { default: "open" }),
      m2o("checked_by", "directus_users", "Who marked it checked."),
      stamp("checked_at", "When."),
      m2o("signed_by", "directus_users", "Who signed it off."),
      stamp("signed_at", "When."),
      json("reopened", "List: who, who agreed, when, why."),
      longText("note", "A note."),
    ],
  },
  {
    collection: "ledger_bank_checks",
    icon: "account_balance",
    note: "One row per bank account per signed-off month (spec-month-close §8). Server token only.",
    fields: () => [
      organization(),
      str("period", "YYYY-MM.", 7, { required: true }),
      m2o("bank_account", "bank_accounts", "The account.", "CASCADE", true),
      str("scope_key", "<bank account>:<period>: one per account and month.", 100, { required: true, unique: true }),
      cents("ledger_balance_cents", "The ledger's balance."),
      cents("bank_balance_cents", "The bank's balance."),
      pick("bank_balance_source", "Where the bank's balance came from.", [["statement", "Statement"], ["feed", "Bank feed"], ["typed", "Typed"]]),
      m2o("statement_import", "bank_statement_imports", "The uploaded statement."),
      m2o("statement_file", "directus_files", "The statement file."),
      m2o("typed_by", "directus_users", "Who typed the balance."),
      stamp("typed_at", "When."),
      cents("on_the_way_cents", "Noted as on the way."),
      json("items", "The items to look at and the noted ones, as they stood."),
      flag("agrees", "The account agrees with the bank."),
    ],
  },
  {
    collection: "ledger_years",
    icon: "calendar_month",
    note: "A fiscal year: open or closed, its tier and pack (spec-month-close §8). Server token only.",
    fields: () => [
      organization(),
      integer("fiscal_year", "The year it ends in.", true),
      str("scope_key", "<organization>:<fiscal_year>: one per community and year.", 100, { required: true, unique: true }),
      date("starts_on", "First day."),
      date("ends_on", "Last day."),
      pick("state", "Open until closed.", [["open", "Open"], ["closed", "Closed"]], { default: "open" }),
      m2o("closing_entry", "ledger_entries", "The closing entry."),
      m2o("closed_by", "directus_users", "Who closed it."),
      stamp("closed_at", "When."),
      cents("revenue_cents", "Annual revenue that sets the tier."),
      m2o("tier_rule", "jurisdiction_rules", "The report_tiers row used."),
      str("tier", "The tier code, copied at close.", 40),
      pick("unpaid_bills", "How unpaid bills were handled.", [
        ["none", "None"],
        ["entered", "Entered"],
        ["left_to_accountant", "Left to the accountant"],
        ["not_answered", "Not answered"],
      ]),
      json("reserve_notes", "Per reserve fund: amount needed, method, date, interest policy, waived, straight-line estimate."),
      m2o("pack_file", "directus_files", "The year-end pack."),
      stamp("pack_made_at", "When the pack was made."),
    ],
  },
  {
    collection: "oversight_groups",
    icon: "groups",
    note: "A named group that holds oversight grants together, e.g. a finance committee (spec-month-close §7.2).",
    fields: () => [
      organization(),
      str("name", "e.g. Finance committee.", 120, { required: true }),
      longText("purpose", "What it is for."),
      m2o("created_by", "directus_users", "Who made it."),
      createdAt(),
      stamp("ended_at", "When it ended."),
    ],
  },
  {
    collection: "oversight_group_members",
    icon: "group_add",
    note: "A member of an oversight group (spec-month-close §7.2). Ended, not deleted.",
    fields: () => [
      m2o("group", "oversight_groups", "The group.", "CASCADE", true),
      organization(),
      m2o("member", "hoa_members", "The member.", "CASCADE", true),
      m2o("added_by", "directus_users", "Who added them."),
      createdAt("added_at"),
      stamp("ended_at", "When they left."),
    ],
  },
  {
    collection: "oversight_grants",
    icon: "key",
    note: "One row per holder per grant (spec-month-close §7.1, §8). Ended, not deleted. Exactly one of holder_member, holder_group.",
    fields: () => [
      organization(),
      m2o("holder_member", "hoa_members", "A person holding it."),
      m2o("holder_group", "oversight_groups", "A group holding it."),
      pick("grant", "The grant.", GRANTS, { required: true }),
      str("preset", "The named set it came from, for display.", 60),
      m2o("given_by", "directus_users", "Who gave it."),
      createdAt("given_at"),
      m2o("ended_by", "directus_users", "Who ended it."),
      stamp("ended_at", "When it ended."),
      longText("note", "A note."),
    ],
  },
  {
    collection: "jurisdiction_rules",
    icon: "gavel",
    note: "Report tiers, limits and dates by state and community kind (spec-month-close §10). Platform data, not per community; seeded from data/jurisdiction-rules.json.",
    fields: () => [
      str("jurisdiction", "US-FL; US for federal rows.", 10, { required: true }),
      pick("community_kind", "Kind of community.", [["condominium", "Condominium"], ["hoa", "HOA"], ["cooperative", "Cooperative"], ["any", "Any"]], { required: true }),
      str("rule", "Which rule (spec-month-close §10.2).", 60, { required: true }),
      date("effective_from", "First fiscal-year end it applies to.", true),
      date("effective_to", "Last one; empty while current."),
      json("data", "The rule's values, shaped per rule."),
      str("citation", "e.g. s. 718.111(13), Fla. Stat. (2026).", 255),
      str("source_url", "Where the text was read.", 500),
      pick("confirmed", "Who confirmed it.", [["confirm_with_counsel", "Confirm with counsel"], ["counsel", "Counsel"], ["cpa", "CPA"]], { default: "confirm_with_counsel" }),
      str("confirmed_by", "Who confirmed.", 120),
      date("confirmed_on", "When."),
      longText("note", "Open questions."),
    ],
  },
];

// ── The run ──────────────────────────────────────────────────────────────────

export interface FundLedgerResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export async function runFundLedgerFields({ api, apply, log = console.log }: FundLedgerOptions): Promise<FundLedgerResult> {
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
      `/permissions?filter=${encodeURIComponent(JSON.stringify({ collection: { _in: [...SERVER_ONLY_COLLECTIONS] } }))}&fields=id,policy,collection,action&limit=-1`
    )
  ).filter((r) => !policies.find((p) => p.id === idOf(r.policy))?.admin_access);

  const problems: string[] = [];
  const made = new Set(NEW_COLLECTIONS.map((c) => c.collection));
  const needed = new Set<string>(["money_approvals"]);
  for (const group of NEW_COLLECTIONS) {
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
  for (const r of rules) problems.push(`${r.collection} is server-only but ${policyName(idOf(r.policy))} has ${r.action} on it (permission #${r.id})`);
  const kind = fieldOf("money_approvals", "kind");
  if (!kind) problems.push("money_approvals.kind does not exist");
  else if (kind.type !== "string") problems.push(`money_approvals.kind exists as "${kind.type}", expected "string"`);
  if (problems.length) throw new Error(`Stopped, nothing written:\n  ${problems.join("\n  ")}`);

  log(`\n🔒 Permissions: no policy row on any of ${SERVER_ONLY_COLLECTIONS.length} new collections, and none is made`);
  skip(`${rules.length} non-admin permission row(s) found on them: none`);

  // ── Collections ────────────────────────────────────────────────────────────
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
  for (const group of NEW_COLLECTIONS) {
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

  // ── money_approvals.kind gains adjust and reopen ───────────────────────────
  log("\n📁 Choices");
  const have: Choice[] = kind.meta?.options?.choices ?? [];
  const missing = APPROVAL_KIND_CHOICES.filter((c) => !have.some((h) => h.value === c.value));
  if (!missing.length) skip("money_approvals.kind has adjust and reopen");
  else {
    await change(`add choice ${missing.map((c) => c.value).join(", ")} to money_approvals.kind (was ${have.map((c) => c.value).join(", ") || "none"})`, () =>
      api("/fields/money_approvals/kind", {
        method: "PATCH",
        body: { meta: { options: { ...(kind.meta?.options ?? {}), choices: [...have, ...missing] } } },
      })
    );
  }

  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });
  return { changes };
}
