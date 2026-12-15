/**
 * Monthly totals typed by hand: the one schema change of package FD.6
 * (docs/spec-finance-dashboard.md §6.1). The command is
 * scripts/add-month-totals.ts; this is the work, taking the Directus client as
 * an argument so tests run it against a fake one.
 *
 * Idempotent: every step reads what is there first and skips what exists. A dry
 * run makes GET requests only. Nothing is written if an existing field has a
 * different type, or a policy already names `month_totals`.
 *
 * `month_totals` is server token only: no permission row is made.
 * `hoa_organizations.month_totals_on` is written by the app's routes only, so
 * no non-admin create, update or share rule may grant it.
 */
import type { FinanceApi } from "./finance-dashboard-fields";

export interface MonthTotalsOptions {
  api: FinanceApi;
  apply: boolean;
  log?: (line: string) => void;
}

export const COLLECTION = "month_totals";
export const ORG_FLAG = "month_totals_on";
const ORG = "hoa_organizations";

interface FieldSpec {
  field: string;
  type: string;
  schema?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  relation?: { to: string; onDelete: "SET NULL" | "CASCADE" };
}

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
const author = (field: string, special: "user-created" | "user-updated"): FieldSpec => ({
  ...m2o(field, "directus_users", ""),
  meta: { special: [special], interface: "select-dropdown-m2o", display: "user", readonly: true, width: "half" },
});
const stamp = (field: string, special: "date-created" | "date-updated"): FieldSpec => ({
  field,
  type: "timestamp",
  schema: { is_nullable: true },
  meta: { special: [special], interface: "datetime", readonly: true, width: "half" },
});

export const MONTH_FIELDS: readonly FieldSpec[] = [
  m2o("organization", ORG, "The community.", "CASCADE", true),
  {
    field: "month",
    type: "string",
    schema: { is_nullable: false, max_length: 7 },
    meta: { interface: "input", width: "half", required: true, note: "YYYY-MM." },
  },
  {
    // Directus has no unique index over several columns: one string carries "one per community and month".
    field: "scope_key",
    type: "string",
    schema: { is_nullable: false, is_unique: true, max_length: 50 },
    meta: { interface: "input", readonly: true, width: "full", required: true, note: '"<organization>:<month>".' },
  },
  {
    field: "lines",
    type: "json",
    schema: { is_nullable: false },
    meta: {
      interface: "input-code",
      options: { language: "json" },
      special: ["cast-json"],
      width: "full",
      required: true,
      note: "[{ kind: income | expense, category, fund, amount }]. Keys from core/shared/finance/categories.ts; fund null: Operating.",
    },
  },
  {
    field: "closing_balance",
    type: "decimal",
    schema: { is_nullable: false, numeric_precision: 12, numeric_scale: 2 },
    meta: { interface: "input", width: "half", required: true, note: "What the bank statement says the month ended with." },
  },
  m2o("statement", "hoa_financial_reports", "The month's bank statement. Who may open it is the report's own audience."),
  {
    field: "set_aside_at",
    type: "timestamp",
    schema: { is_nullable: true },
    meta: { interface: "datetime", width: "half", note: "When the year was switched to recorded money. Empty: in use." },
  },
  m2o("set_aside_by", "directus_users", "Who switched it."),
  { field: "set_aside_reason", type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", width: "full", note: "Why." } },
  author("user_created", "user-created"),
  stamp("date_created", "date-created"),
  author("user_updated", "user-updated"),
  stamp("date_updated", "date-updated"),
];

export const FLAG_FIELD: FieldSpec = {
  field: ORG_FLAG,
  type: "boolean",
  schema: { is_nullable: false, default_value: false },
  meta: {
    interface: "boolean",
    special: ["cast-boolean"],
    width: "half",
    note: "The board has typed monthly totals, so owners see Finances at the Records level. Written only by the app's server routes.",
  },
};

export async function runMonthTotalsFields({ api, apply, log = console.log }: MonthTotalsOptions): Promise<{ changes: string[] }> {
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
  const policies = await list("/policies?fields=id,name,admin_access&limit=-1");
  const policyName = (id: string | null) => policies.find((p) => p.id === id)?.name ?? id ?? "public";
  const rules = (
    await list(
      `/permissions?filter=${encodeURIComponent(JSON.stringify({ collection: { _in: [ORG, COLLECTION] } }))}&fields=id,policy,collection,action,fields&limit=-1`
    )
  ).filter((r) => !policies.find((p) => p.id === idOf(r.policy))?.admin_access);

  const groups = [
    { collection: COLLECTION, fields: MONTH_FIELDS },
    { collection: ORG, fields: [FLAG_FIELD] },
  ];
  const problems: string[] = [];
  for (const g of groups) {
    for (const spec of g.fields) {
      const current = fieldOf(g.collection, spec.field);
      if (current && current.type !== spec.type) problems.push(`${g.collection}.${spec.field} exists as "${current.type}", expected "${spec.type}"`);
    }
  }
  for (const r of rules.filter((r) => r.collection === COLLECTION)) {
    problems.push(`${COLLECTION} is server-only but ${policyName(idOf(r.policy))} has ${r.action} on it (permission #${r.id})`);
  }
  if (!collections.has("hoa_financial_reports")) problems.push("hoa_financial_reports does not exist");
  if (problems.length) throw new Error(`Stopped, nothing written:\n  ${problems.join("\n  ")}`);

  // ── The collection and the fields ──────────────────────────────────────────
  log("\n📁 New collection");
  if (collections.has(COLLECTION)) skip(`collection ${COLLECTION} exists`);
  else {
    await change(`create collection ${COLLECTION}`, () =>
      api("/collections", {
        method: "POST",
        body: {
          collection: COLLECTION,
          meta: { collection: COLLECTION, icon: "calendar_month", note: "One month's totals typed by the board (spec-finance-dashboard §6). Server token only." },
          schema: { name: COLLECTION },
          fields: [{ field: "id", type: "uuid", meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] }, schema: { is_primary_key: true, has_auto_increment: false } }],
        },
      })
    );
  }
  for (const g of groups) {
    log(`\n📁 ${g.collection}`);
    for (const { relation, ...body } of g.fields) {
      const name = `${g.collection}.${body.field}`;
      if (fieldOf(g.collection, body.field)) skip(`${name} exists`);
      else {
        const extra = [
          body.schema?.default_value !== undefined ? `default ${body.schema.default_value}` : "",
          body.schema?.is_unique ? "unique" : "",
          body.schema?.is_nullable === false ? "required" : "",
        ].filter(Boolean);
        await change(`create ${name} (${[body.type, ...extra].join(", ")})`, () => api(`/fields/${g.collection}`, { method: "POST", body }));
      }
      if (!relation || relations.some((r) => r.collection === g.collection && r.field === body.field && r.related_collection)) continue;
      await change(`relate ${name} → ${relation.to} (on delete ${relation.onDelete})`, () =>
        api("/relations", {
          method: "POST",
          body: { collection: g.collection, field: body.field, related_collection: relation.to, meta: { sort_field: null }, schema: { on_delete: relation.onDelete } },
        })
      );
    }
  }

  // ── The flag is route-written ──────────────────────────────────────────────
  log(`\n🔒 Permissions: none on ${COLLECTION}; no non-admin write on ${ORG}.${ORG_FLAG}`);
  const orgFields = fieldRows.filter((r) => r.collection === ORG).map((r) => r.field as string);
  const writes = rules.filter((r) => r.collection === ORG && ["create", "update", "share"].includes(r.action));
  let shut = 0;
  for (const r of writes) {
    const current: string[] = Array.isArray(r.fields) ? r.fields : r.fields ? String(r.fields).split(",") : [];
    const every = current.includes("*");
    if (!every && !current.includes(ORG_FLAG)) continue;
    shut++;
    const next = (every ? orgFields : current).filter((f) => f !== ORG_FLAG);
    await change(`set ${policyName(idOf(r.policy))} ${r.action} on ${ORG} (#${r.id}) to ${next.length} fields, without ${ORG_FLAG}`, () =>
      api(`/permissions/${r.id}`, { method: "PATCH", body: { fields: next } })
    );
  }
  if (!shut) skip(`${writes.length} write rule(s) checked: none grants it`);

  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });
  return { changes };
}
