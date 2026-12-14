/**
 * Phase 7's one schema change (package 7.0, docs/spec-payment-plans.md §9).
 * The command is scripts/add-payment-plan-fields.ts; this is the work, taking
 * the Directus client as an argument so tests run it against a fake one.
 *
 *   payment_plans (new)                  One household's plan for one home.
 *   money_approvals.payment_plan         The plan a `plan` approval decides.
 *   money_approvals.kind                 gains the choice `plan`.
 *   payment_requests.source              keeps the choice `plan` (added if missing).
 *   hoa_organizations.payment_plan_rules json: { owners_may_ask, max_installments,
 *                                        min_installment_cents, min_total_cents }.
 *
 * Idempotent: every step reads what is there first and skips what exists, so a
 * run stopped part way (Directus answers 503 "Under pressure" at times) is
 * finished by running it again. A dry run makes GET requests only. Nothing is
 * written if a field is there as another type, a collection it needs is
 * missing, or a policy already names the new collection. `payment_plans`
 * carries `organization` and is server token only: no permission row is made
 * for it. The fields in SHUT_FIELDS are written by the app's server only, so
 * no non-admin create, update or share rule may grant them
 * (core/shared/roles/admin-shut-fields.ts). No data is written.
 */
import { ADMIN_SHUT_FIELDS } from "../../core/shared/roles/admin-shut-fields";

export interface PaymentPlanApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface PaymentPlanOptions {
  api: PaymentPlanApi;
  apply: boolean;
  log?: (line: string) => void;
}

export interface PaymentPlanResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export const SERVER_ONLY_COLLECTIONS: readonly string[] = ["payment_plans"];

/** New fields on existing collections that only the server writes. `money_approvals` has no policy rows at all. */
export const SHUT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  hoa_organizations: ["payment_plan_rules"],
};

/** Choices added to existing dropdowns; the ones already there are kept. */
export const CHOICES: ReadonlyArray<{ collection: string; field: string; choices: ReadonlyArray<readonly [string, string]> }> = [
  { collection: "money_approvals", field: "kind", choices: [["plan", "Payment plan"]] },
  { collection: "payment_requests", field: "source", choices: [["plan", "Payment plan"]] },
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
/** A dropdown. With a default it is not null and starts there; without one it starts empty. */
const pick = (field: string, note: string, pairs: ReadonlyArray<readonly [string, string]>, dflt?: string): FieldSpec => ({
  field,
  type: "string",
  schema: dflt === undefined ? { is_nullable: true } : { is_nullable: false, default_value: dflt },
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
const stampOf = (field: "date_created" | "date_updated"): FieldSpec => ({
  field,
  type: "timestamp",
  schema: { is_nullable: true },
  meta: { special: [field === "date_created" ? "date-created" : "date-updated"], interface: "datetime", readonly: true, width: "half" },
});

// ── What is made ─────────────────────────────────────────────────────────────

export const NEW_COLLECTIONS: ReadonlyArray<{ collection: string; icon: string; note: string; fields: () => FieldSpec[] }> = [
  {
    collection: "payment_plans",
    icon: "event_repeat",
    note: "One household's payment plan for one home: what it closed and the installments billed in its place (spec-payment-plans). Server token only.",
    fields: () => [
      m2o("organization", "hoa_organizations", "The community.", "CASCADE", true),
      m2o("member", "hoa_members", "Who owes."),
      str("member_name", "Who owes, as named then. Kept if the member is deleted."),
      m2o("unit", "hoa_units", "The home."),
      pick(
        "status",
        "Where the plan is.",
        [
          ["asked", "Asked"],
          ["active", "Active"],
          ["paid_off", "Paid off"],
          ["ended", "Ended early"],
          ["rejected", "Rejected"],
          ["withdrawn", "Withdrawn"],
        ],
        "asked",
      ),
      str("open_key", "<organization>:<member>:<unit> while asked or active; empty after. One open plan per home and owner.", 255, { unique: true }),
      integer("total_cents", "What the plan covered when asked, in cents."),
      json("installments", "[{ n, due, cents }]: as asked, then as settled at approval."),
      json("covered", "The charge ids the plan covered when asked."),
      json("moved", "[{ charge, fund, request_type, cents, amount_before }]: what approval took off each charge."),
      flag("autopay", "Autopay pays the installments."),
      longText("note", "The owner's note to the board."),
      m2o("approval", "money_approvals", "The approval that decides the ask."),
      m2o("requested_by", "directus_users", "Who asked."),
      stamp("approved_at", "When the board approved it."),
      stamp("ended_at", "When it was paid off or ended."),
      pick("end_reason", "Why it ended early.", [["board", "The board ended it"], ["sold", "The home was sold"]]),
      date("late_since", "The first late installment's due date. Empty: on track."),
      json("notices", "[{ kind, n, at }]: what the owner and treasurer were told."),
      stampOf("date_created"),
      stampOf("date_updated"),
    ],
  },
];

export const NEW_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  { collection: "money_approvals", fields: () => [m2o("payment_plan", "payment_plans", "The payment plan, for kind plan.")] },
  {
    collection: "hoa_organizations",
    fields: () => [json("payment_plan_rules", "{ owners_may_ask, max_installments, min_installment_cents, min_total_cents }. Empty: the defaults. Written only by the app's server routes.")],
  },
];

// ── The run ──────────────────────────────────────────────────────────────────

export async function runPaymentPlanFields({ api, apply, log = console.log }: PaymentPlanOptions): Promise<PaymentPlanResult> {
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
  for (const c of CHOICES) {
    const field = fieldOf(c.collection, c.field);
    if (!field) problems.push(`${c.collection}.${c.field} does not exist: cannot add its choices`);
    else if (field.type !== "string") problems.push(`${c.collection}.${c.field} is "${field.type}", expected "string"`);
  }
  for (const r of rules.filter((r) => SERVER_ONLY_COLLECTIONS.includes(r.collection))) {
    problems.push(`${r.collection} is server-only but ${policyName(idOf(r.policy))} has ${r.action} on it (permission #${r.id})`);
  }
  if (problems.length) throw new Error(`Stopped, nothing written:\n  ${problems.join("\n  ")}`);

  // ── The new fields are server-written ──────────────────────────────────────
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
        const choices = (body.meta?.options as { choices?: Array<{ value: string }> } | undefined)?.choices;
        const extra = [
          choices ? `choices ${choices.map((c) => c.value).join("/")}` : "",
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

  // ── Choices on existing dropdowns ──────────────────────────────────────────
  log("\n📁 Choices");
  for (const c of CHOICES) {
    const field = fieldOf(c.collection, c.field)!;
    const have = (field.meta?.options?.choices ?? []) as Array<{ value: string; text: string }>;
    const values = have.map((h) => h.value);
    const missing = c.choices.filter(([v]) => !values.includes(v));
    if (!missing.length) {
      skip(`${c.collection}.${c.field} has ${c.choices.map(([v]) => v).join(", ")}`);
      continue;
    }
    const want = [...have, ...missing.map(([value, text]) => ({ value, text }))];
    await change(`add ${missing.map(([v]) => v).join(", ")} to ${c.collection}.${c.field}`, () =>
      api(`/fields/${c.collection}/${c.field}`, { method: "PATCH", body: { meta: { options: { ...(field.meta?.options ?? {}), choices: want } } } }),
    );
  }

  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });
  return { changes };
}
