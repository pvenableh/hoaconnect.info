/**
 * The Finances page's one schema change (package FD.1,
 * docs/plan-finance-dashboard.md §6). The command is
 * scripts/add-finance-dashboard.ts; this is the work, taking the Directus
 * client as an argument so tests run it against a fake one.
 *
 * Idempotent: every step reads what is there first and skips what exists. A dry
 * run makes GET requests only. Nothing is written if an existing field has a
 * different type, or a policy already names a server-only collection.
 *
 * `budgets` and `budget_lines` are server token only: no permission row is
 * made. The two `hoa_organizations` switches are written by the app's routes
 * only, so no non-admin create, update or share rule may grant them.
 */
import { EXPENSE_CATEGORIES } from "../../core/shared/finance/categories";

export interface FinanceApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface FinanceOptions {
  api: FinanceApi;
  apply: boolean;
  log?: (line: string) => void;
}

export const SERVER_ONLY_COLLECTIONS: readonly string[] = ["budgets", "budget_lines"];

const ORG = "hoa_organizations";
export const ORG_SWITCHES: readonly string[] = ["owners_see_finances", "owners_see_vendors"];

// ── Field shapes ─────────────────────────────────────────────────────────────

type Choice = { value: string; text: string };

export const CATEGORY_CHOICES: readonly Choice[] = EXPENSE_CATEGORIES.map((c) => ({ value: c.key, text: c.label }));

interface FieldSpec {
  field: string;
  type: string;
  schema?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  relation?: { to: string; onDelete: "SET NULL" | "CASCADE" };
}

const flag = (field: string, note: string, dflt: boolean): FieldSpec => ({
  field,
  type: "boolean",
  schema: { is_nullable: false, default_value: dflt },
  meta: { interface: "boolean", special: ["cast-boolean"], width: "half", note },
});
const pick = (field: string, note: string, choices: readonly Choice[], extra: { default?: string; required?: boolean } = {}): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: !extra.required && extra.default === undefined, ...(extra.default === undefined ? {} : { default_value: extra.default }) },
  meta: { interface: "select-dropdown", display: "labels", width: "half", note, options: { choices }, ...(extra.required ? { required: true } : {}) },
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
const organization = () => m2o("organization", ORG, "The community.", "CASCADE", true);
const author = (field: string, special: "user-created" | "user-updated"): FieldSpec => ({
  ...m2o(field, "directus_users", special === "user-created" ? "Who made it." : "Who changed it last."),
  meta: { special: [special], interface: "select-dropdown-m2o", display: "user", readonly: true, width: "half" },
});
const stamp = (field: string, special: "date-created" | "date-updated"): FieldSpec => ({
  field,
  type: "timestamp",
  schema: { is_nullable: true },
  meta: { special: [special], interface: "datetime", readonly: true, width: "half" },
});

export const NEW_COLLECTIONS: ReadonlyArray<{ collection: string; icon: string; note: string; fields: () => FieldSpec[] }> = [
  {
    collection: "budgets",
    icon: "request_quote",
    note: "One budget per community, fiscal year and fund (plan-finance-dashboard §5a). Server token only.",
    fields: () => [
      organization(),
      {
        field: "fiscal_year",
        type: "integer",
        schema: { is_nullable: false },
        meta: { interface: "input", width: "half", required: true, note: "The year the fiscal year ends in." },
      },
      m2o("fund", "finance_funds", "Empty: Operating."),
      {
        // Directus has no unique index over several columns, and `fund` is
        // nullable: one string carries "one per community, year and fund".
        field: "scope_key",
        type: "string",
        schema: { is_nullable: false, is_unique: true, max_length: 100 },
        meta: {
          interface: "input",
          readonly: true,
          width: "full",
          required: true,
          note: '"<organization>:<fiscal_year>:<fund id, or operating>". Operating is stored with no fund.',
        },
      },
      pick("state", "Draft until adopted.", [{ value: "draft", text: "Draft" }, { value: "adopted", text: "Adopted" }], { default: "draft" }),
      { field: "adopted_on", type: "date", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note: "When the board adopted it." } },
      m2o("document", "hoa_financial_reports", "The budget PDF the board voted on."),
      pick("started_from", "What the first figures were filled from.", [
        { value: "actuals", text: "Last year's spending" },
        { value: "budget", text: "Last year's budget" },
        { value: "blank", text: "Blank" },
      ]),
      author("user_created", "user-created"),
      stamp("date_created", "date-created"),
      author("user_updated", "user-updated"),
      stamp("date_updated", "date-updated"),
    ],
  },
  {
    collection: "budget_lines",
    icon: "format_list_numbered",
    note: "A budget's amount for one category (plan-finance-dashboard §5a). Server token only.",
    fields: () => [
      organization(),
      m2o("budget", "budgets", "The budget.", "CASCADE", true),
      pick("kind", "Money in or out.", [{ value: "income", text: "Money in" }, { value: "expense", text: "Money out" }], { required: true }),
      {
        field: "category",
        type: "string",
        schema: { is_nullable: false, max_length: 40 },
        meta: {
          interface: "input",
          width: "half",
          required: true,
          note: "Money out: an expense category key. Money in: an income group key (core/shared/finance/categories.ts).",
        },
      },
      {
        field: "amount",
        type: "decimal",
        schema: { is_nullable: false, numeric_precision: 12, numeric_scale: 2 },
        meta: { interface: "input", width: "half", required: true, note: "The year's amount." },
      },
      {
        field: "months",
        type: "json",
        schema: { is_nullable: true },
        meta: {
          interface: "input-code",
          options: { language: "json" },
          special: ["cast-json"],
          width: "full",
          note: "Twelve amounts from the fiscal year's first month. Empty: spread evenly.",
        },
      },
    ],
  },
];

export const NEW_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  {
    collection: ORG,
    fields: () => [
      flag("owners_see_finances", "Owners can see Finances. Written only by the app's server routes.", true),
      flag("owners_see_vendors", "Owners can see vendors on Finances. Written only by the app's server routes.", false),
    ],
  },
  {
    collection: "payment_expenses",
    fields: () => [
      m2o("vendor_ref", "hoa_vendors", "The directory vendor paid. `vendor` keeps what was typed."),
      flag("paid_at_bank", "Recorded from a bank debit, already paid.", false),
    ],
  },
  {
    collection: "hoa_vendors",
    fields: () => {
      const spec = pick("default_category", "Usual expense category", CATEGORY_CHOICES);
      return [{ ...spec, meta: { ...spec.meta, translations: [{ language: "en-US", translation: "Usual expense category" }] } }];
    },
  },
];

// ── The run ──────────────────────────────────────────────────────────────────

export interface FinanceResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export async function runFinanceDashboardFields({ api, apply, log = console.log }: FinanceOptions): Promise<FinanceResult> {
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
        JSON.stringify({ collection: { _in: [ORG, ...SERVER_ONLY_COLLECTIONS] } })
      )}&fields=id,policy,collection,action,fields&limit=-1`
    )
  ).filter((r) => !policies.find((p) => p.id === idOf(r.policy))?.admin_access);

  const all = [...NEW_COLLECTIONS, ...NEW_FIELDS];
  const problems: string[] = [];
  for (const group of all) {
    for (const spec of group.fields()) {
      const current = fieldOf(group.collection, spec.field);
      if (current && current.type !== spec.type) {
        problems.push(`${group.collection}.${spec.field} exists as "${current.type}", expected "${spec.type}"`);
      }
    }
  }
  for (const r of rules.filter((r) => SERVER_ONLY_COLLECTIONS.includes(r.collection))) {
    problems.push(`${r.collection} is server-only but ${policyName(idOf(r.policy))} has ${r.action} on it (permission #${r.id})`);
  }
  const category = fieldOf("payment_expenses", "category");
  if (!category) problems.push("payment_expenses.category does not exist");
  if (problems.length) throw new Error(`Stopped, nothing written:\n  ${problems.join("\n  ")}`);

  // ── Collections and fields ─────────────────────────────────────────────────
  log("\n📁 New collections");
  for (const c of NEW_COLLECTIONS) {
    if (collections.has(c.collection)) skip(`collection ${c.collection} exists`);
    else {
      await change(`create collection ${c.collection}`, () =>
        api("/collections", {
          method: "POST",
          body: {
            collection: c.collection,
            meta: { collection: c.collection, icon: c.icon, note: c.note },
            schema: { name: c.collection },
            fields: [{ field: "id", type: "uuid", meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] }, schema: { is_primary_key: true, has_auto_increment: false } }],
          },
        })
      );
    }
  }

  // Fields after every new collection exists: budget_lines points at budgets.
  for (const group of all) {
    log(`\n📁 ${group.collection}`);
    for (const { relation, ...body } of group.fields()) {
      const name = `${group.collection}.${body.field}`;
      if (fieldOf(group.collection, body.field)) skip(`${name} exists`);
      else {
        const extra = [body.schema?.default_value !== undefined ? `default ${body.schema.default_value}` : "", body.schema?.is_unique ? "unique" : ""].filter(Boolean);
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

  // ── payment_expenses.category: six choices become twelve ───────────────────
  log("\n📁 Choices");
  const have: Choice[] = category.meta?.options?.choices ?? [];
  // A value someone added by hand stays in the list, after the twelve.
  const want = [...CATEGORY_CHOICES, ...have.filter((h) => !CATEGORY_CHOICES.some((c) => c.value === h.value))];
  const asText = (list: readonly Choice[]) => JSON.stringify(list.map((c) => [c.value, c.text]));
  if (asText(have) === asText(want)) skip("payment_expenses.category has every choice");
  else {
    const added = want.filter((w) => !have.some((h) => h.value === w.value)).map((w) => w.value);
    await change(
      `set payment_expenses.category choices to ${want.map((w) => w.value).join(", ")} (was ${have.map((h) => h.value).join(", ") || "none"}; adds ${added.join(", ") || "none"}, relabels the kept ones)`,
      () => api("/fields/payment_expenses/category", { method: "PATCH", body: { meta: { options: { ...(category.meta?.options ?? {}), choices: want } } } })
    );
  }

  // ── The switches are route-written ─────────────────────────────────────────
  log(`\n🔒 Permissions: no non-admin write on ${ORG_SWITCHES.join(", ")}`);
  const orgFields = [...new Set([...fieldRows.filter((r) => r.collection === ORG).map((r) => r.field), ...ORG_SWITCHES])];
  const writes = rules.filter((r) => r.collection === ORG && ["create", "update", "share"].includes(r.action));
  let shut = 0;
  for (const r of writes) {
    const current: string[] = Array.isArray(r.fields) ? r.fields : r.fields ? String(r.fields).split(",") : [];
    const every = current.includes("*");
    if (!every && !current.some((f) => ORG_SWITCHES.includes(f))) continue;
    shut++;
    const next = (every ? orgFields : current).filter((f) => !ORG_SWITCHES.includes(f));
    await change(`set ${policyName(idOf(r.policy))} ${r.action} on ${ORG} (#${r.id}) to ${next.length} fields, without the switches`, () =>
      api(`/permissions/${r.id}`, { method: "PATCH", body: { fields: next } })
    );
  }
  if (!shut) skip(`${writes.length} write rule(s) checked: none grants them`);

  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });
  return { changes };
}
