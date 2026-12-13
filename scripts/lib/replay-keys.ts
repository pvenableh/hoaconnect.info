/**
 * Package 4.12's schema change (docs/plan-payments-easy.md, Phase 4 table):
 * replay keys on the money writes that can be sent twice, and a dated history
 * of the late-fee settings. The command is scripts/add-replay-keys.ts; this is
 * the work, taking the Directus client as an argument so tests run it against
 * a fake one.
 *
 * (a) Directus declares only single-field unique constraints, so each write
 *     that must refuse a second copy gets one nullable unique string the app
 *     computes (Postgres allows many NULLs under UNIQUE; rows written before
 *     the keys read null):
 *
 *   money_approvals.client_key            <kind>:<clientKey>: one approval per ask
 *                                          (credit and refund asks, the paid-ahead
 *                                          batch, whose retry finds its approval)
 *   payment_transactions.dedupe_key       bank_row:<bank row>: one payment per bank
 *                                          row, whoever records it
 *   payment_allocations.application_key   credit_applied:<transaction>:<held cents
 *                                          before>, on the first row of one
 *                                          application of held credit: the worker
 *                                          and applyCreditNow apply it once
 *   payment_schedules.dedupe_key          <schedule_group>:<fund>: one schedule
 *                                          group per wizard submit
 *   bank_transactions.payout_key          the payout's id while the row is matched
 *                                          to it: one row per payout
 *   statement_sends.send_key              <request key>:<member>: one statement
 *                                          per household per send (a new
 *                                          server-only collection)
 *
 *     A new field holds no values, so nothing can collide. A field that exists
 *     without uniqueness is made unique only when no two rows share a value.
 *
 * (b) hoa_organizations.late_fee_history: `[{ from: "YYYY-MM-DD", enabled,
 *     kind, amount, percent, repeat, cap, graceDays }]`, shaped like
 *     `interest_rate_history`. Each community without one is seeded with one
 *     entry: its settings now, from the day it was made (the reader takes the
 *     first entry for any earlier day).
 *
 * Permissions: none are added. No policy may name statement_sends, and no
 * policy may create or update one of the touched collections with "*" (that
 * would let a person write a key); the run stops before any write if one does.
 *
 * Idempotent: every step reads what is there first and skips what exists. A dry
 * run makes GET requests only.
 */
import { lateFeeSettingsOf } from "../../core/shared/billing/late-fee-defaults";

export interface ReplayApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface ReplayOptions {
  api: ReplayApi;
  apply: boolean;
  log?: (line: string) => void;
}

interface FieldSpec {
  field: string;
  type: string;
  schema?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  relation?: { to: string; onDelete: "SET NULL" | "CASCADE" };
}

const MAX_KEY = 255;

const key = (field: string, note: string): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: true, is_unique: true, max_length: MAX_KEY },
  meta: { interface: "input", hidden: true, readonly: true, width: "full", note },
});

/** The unique keys on collections that exist. */
export const REPLAY_KEYS: ReadonlyArray<{ collection: string; spec: FieldSpec }> = [
  { collection: "money_approvals", spec: key("client_key", "Replay key of the ask, <kind>:<clientKey>: a second submit finds this approval.") },
  { collection: "payment_transactions", spec: key("dedupe_key", "Replay key: bank_row:<bank row> on a payment recorded from a bank row (one payment per row).") },
  {
    collection: "payment_allocations",
    spec: key("application_key", "credit_applied:<transaction>:<held cents before>, on the first row of one application of held credit (applied once)."),
  },
  { collection: "payment_schedules", spec: key("dedupe_key", "Replay key: <schedule_group>:<fund> (one group per wizard submit).") },
  { collection: "bank_transactions", spec: key("payout_key", "The payout's id while this row is matched to it: one row per payout.") },
];

const nullable = { is_nullable: true };
const m2o = (field: string, to: string, note: string, onDelete: "SET NULL" | "CASCADE", required = false): FieldSpec => ({
  field,
  type: "uuid",
  schema: { is_nullable: !required },
  meta: {
    interface: "select-dropdown-m2o",
    ...(to === "directus_users" ? { display: "user" } : { display: "related-values" }),
    width: "half",
    note,
    ...(required ? { required: true } : {}),
  },
  relation: { to, onDelete },
});
const date = (field: string, note: string): FieldSpec => ({ field, type: "date", schema: nullable, meta: { interface: "datetime", width: "half", note } });

export const STATEMENT_SENDS = "statement_sends";

/** The new collection: one row per household per statement send. */
const STATEMENT_SEND_FIELDS = (): FieldSpec[] => [
  m2o("organization", "hoa_organizations", "The community.", "CASCADE", true),
  m2o("member", "hoa_members", "The household.", "SET NULL"),
  { ...key("send_key", "<request key>:<member>: one statement per household per send."), schema: { is_nullable: false, is_unique: true, max_length: MAX_KEY } },
  date("period_from", "The statement's first day."),
  date("period_to", "The statement's last day."),
  {
    field: "status",
    type: "string",
    schema: { is_nullable: false, default_value: "sending" },
    meta: {
      interface: "select-dropdown",
      display: "labels",
      width: "half",
      note: "Sending until the email is handed off.",
      options: { choices: [{ value: "sending", text: "Sending" }, { value: "sent", text: "Sent" }, { value: "failed", text: "Failed" }] },
    },
  },
  m2o("sent_by", "directus_users", "Who sent it.", "SET NULL"),
  { field: "date_created", type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, width: "half" } },
];

export const LATE_FEE_HISTORY: FieldSpec = {
  field: "late_fee_history",
  type: "json",
  schema: nullable,
  meta: {
    interface: "input-code",
    options: { language: "json" },
    special: ["cast-json"],
    readonly: true,
    note: '[{ from: "YYYY-MM-DD", enabled, kind, amount, percent, repeat, cap, graceDays }]: the late-fee settings in force from each day.',
  },
};

/** The org fields the seed entry reads. */
const LATE_FEE_FIELDS = ["late_fee_enabled", "late_fee_amount", "late_fee_kind", "late_fee_percent", "late_fee_repeat", "late_fee_cap", "payment_grace_period_days"] as const;

/** A community's first history entry: its settings now, from the day it was made. */
export function seedEntry(org: Record<string, any>, today: string): Record<string, unknown> {
  const s = lateFeeSettingsOf(org as never);
  const made = typeof org.date_created === "string" && /^\d{4}-\d{2}-\d{2}/.test(org.date_created) ? org.date_created.slice(0, 10) : today;
  return { from: made, enabled: s.enabled, kind: s.kind, amount: s.amount, percent: s.percent, repeat: s.repeat, cap: s.cap, graceDays: s.graceDays };
}

const hasHistory = (raw: unknown): boolean => {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return false;
    }
  }
  return Array.isArray(v) && v.length > 0;
};

export interface ReplayResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export async function runReplayKeys({ api, apply, log = console.log }: ReplayOptions, today: string = new Date().toISOString().slice(0, 10)): Promise<ReplayResult> {
  const changes: string[] = [];
  const change = async (what: string, done: string, run: () => Promise<unknown>) => {
    changes.push(what);
    if (!apply) return log(`   🔎 would ${what}`);
    await run();
    log(`   ✅ ${done}`);
  };
  const skip = (what: string) => log(`   ⏭️  ${what}`);
  const list = async (path: string): Promise<any[]> => (await api(path)) ?? [];
  const q = (v: unknown) => encodeURIComponent(JSON.stringify(v));
  const idOf = (v: any): string | null => (v == null ? null : typeof v === "object" ? String(v.id) : String(v));

  // ── What is there ──────────────────────────────────────────────────────────
  const collections = new Set((await list("/collections")).map((c) => c.collection));
  const fieldRows = await list("/fields");
  const fieldOf = (c: string, f: string) => fieldRows.find((r) => r.collection === c && r.field === f);
  const relations = await list("/relations");
  const hasRelation = (c: string, f: string) => relations.some((r) => r.collection === c && r.field === f && r.related_collection);
  for (const c of [...new Set(REPLAY_KEYS.map((k) => k.collection)), "hoa_organizations", "hoa_members"]) {
    if (!collections.has(c)) throw new Error(`${c} does not exist: run its setup script first`);
  }

  // ── Permissions (before any write) ─────────────────────────────────────────
  log("\n🔒 Policies on the touched collections");
  const touched = [...new Set([...REPLAY_KEYS.map((k) => k.collection), "hoa_organizations", STATEMENT_SENDS])];
  const policies = await list("/policies?fields=id,name&limit=-1");
  const policyName = (id: string | null) => policies.find((p) => String(p.id) === id)?.name ?? id ?? "?";
  const rules = await list(`/permissions?filter=${q({ collection: { _in: touched } })}&fields=id,policy,collection,action,fields&limit=-1`);
  const naming = rules.filter((r) => r.collection === STATEMENT_SENDS);
  if (naming.length) throw new Error(`Stopped: a policy names ${STATEMENT_SENDS}, which is server-only (permission ${naming.map((r) => `#${r.id}`).join(", ")})`);
  const fieldsOfRule = (r: any): string[] => (Array.isArray(r.fields) ? r.fields : r.fields ? String(r.fields).split(",") : []);
  const newField = (c: string) => [...REPLAY_KEYS.filter((k) => k.collection === c).map((k) => k.spec.field), ...(c === "hoa_organizations" ? [LATE_FEE_HISTORY.field] : [])];
  const open = rules.filter((r) => (r.action === "create" || r.action === "update") && touched.includes(r.collection) && r.collection !== STATEMENT_SENDS)
    .filter((r) => fieldsOfRule(r).some((f) => f === "*" || newField(r.collection).includes(f)));
  for (const r of rules.filter((r) => r.collection !== STATEMENT_SENDS && (r.action === "create" || r.action === "update"))) {
    log(`   · ${policyName(idOf(r.policy))}: ${r.action} ${r.collection} (#${r.id}), ${fieldsOfRule(r).includes("*") ? "every field" : `${fieldsOfRule(r).length} fields`}`);
  }
  if (open.length) {
    throw new Error(
      `Stopped: a policy could write a new key or the late-fee history (permission ${open.map((r) => `#${r.id} ${r.action} ${r.collection}`).join(", ")}). Give it a field list without them, then run again.`
    );
  }
  log(`   ✅ no policy writes the new fields; none names ${STATEMENT_SENDS} (${rules.length} rules checked)`);

  // ── Fields ─────────────────────────────────────────────────────────────────
  const ensureRelation = async (collection: string, spec: FieldSpec) => {
    if (!spec.relation || hasRelation(collection, spec.field)) return;
    const { to, onDelete } = spec.relation;
    await change(`relate ${collection}.${spec.field} → ${to} (${onDelete})`, `related ${collection}.${spec.field} → ${to}`, () =>
      api("/relations", { method: "POST", body: { collection, field: spec.field, related_collection: to, meta: { sort_field: null }, schema: { on_delete: onDelete } } })
    );
  };
  const duplicates = async (collection: string, field: string): Promise<Array<{ value: string; count: number }>> => {
    const groups = await list(`/items/${collection}?aggregate[count]=*&groupBy[]=${field}&filter=${q({ [field]: { _nnull: true } })}&limit=-1`);
    return groups.map((g) => ({ value: String(g[field]), count: Number(g.count?.["*"] ?? g.count ?? 0) })).filter((g) => g.count > 1);
  };
  const ensureField = async (collection: string, spec: FieldSpec) => {
    const { relation: _r, ...body } = spec;
    const have = fieldOf(collection, spec.field);
    const unique = (spec.schema as any)?.is_unique === true;
    if (!have) {
      await change(
        `create ${collection}.${spec.field} (${spec.type}${unique ? ", nullable, unique" : ""})`,
        `created ${collection}.${spec.field}`,
        () => api(`/fields/${collection}`, { method: "POST", body })
      );
    } else if (unique && have.schema?.is_unique !== true) {
      const dupes = await duplicates(collection, spec.field);
      if (dupes.length) {
        for (const d of dupes.slice(0, 20)) log(`      ${d.value} × ${d.count}`);
        throw new Error(`${collection}.${spec.field} has ${dupes.length} value(s) held by more than one row; resolve them, then run again`);
      }
      await change(`make ${collection}.${spec.field} unique (no two rows share a value)`, `made ${collection}.${spec.field} unique`, () =>
        api(`/fields/${collection}/${spec.field}`, { method: "PATCH", body: { schema: { is_unique: true } } })
      );
    } else skip(`${collection}.${spec.field} exists${unique ? " and is unique" : ""}`);
    await ensureRelation(collection, spec);
  };

  log("\n🔑 Replay keys");
  for (const k of REPLAY_KEYS) await ensureField(k.collection, k.spec);

  log(`\n📁 ${STATEMENT_SENDS}`);
  if (collections.has(STATEMENT_SENDS)) skip(`collection ${STATEMENT_SENDS} exists`);
  else {
    await change(`create collection ${STATEMENT_SENDS} (server token only)`, `created collection ${STATEMENT_SENDS}`, () =>
      api("/collections", {
        method: "POST",
        body: {
          collection: STATEMENT_SENDS,
          meta: { collection: STATEMENT_SENDS, icon: "outgoing_mail", note: "One row per household per statement send (package 4.12). Server token only." },
          schema: { name: STATEMENT_SENDS },
          fields: [{ field: "id", type: "uuid", meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] }, schema: { is_primary_key: true, has_auto_increment: false } }],
        },
      })
    );
  }
  for (const f of STATEMENT_SEND_FIELDS()) await ensureField(STATEMENT_SENDS, f);

  // ── Late-fee history ───────────────────────────────────────────────────────
  log("\n📜 hoa_organizations.late_fee_history");
  const hadHistory = !!fieldOf("hoa_organizations", LATE_FEE_HISTORY.field);
  await ensureField("hoa_organizations", LATE_FEE_HISTORY);
  const orgs = await list(
    `/items/hoa_organizations?fields=${["id", "name", "slug", "date_created", ...LATE_FEE_FIELDS, ...(hadHistory ? [LATE_FEE_HISTORY.field] : [])].join(",")}&limit=-1`
  );
  const bare = orgs.filter((o) => !hasHistory(o[LATE_FEE_HISTORY.field]));
  if (!bare.length) skip("every community has a late-fee history");
  for (const o of bare) {
    const entry = seedEntry(o, today);
    const words = `${entry.enabled ? "on" : "off"}, ${entry.kind} ${entry.amount}${entry.percent != null ? ` or ${entry.percent}%` : ""}, ${entry.repeat}, ${entry.graceDays} days grace${entry.cap != null ? `, cap ${entry.cap}` : ""}`;
    await change(`seed ${o.slug || o.name || o.id}'s history from ${entry.from} (${words})`, `seeded ${o.slug || o.name || o.id}`, () =>
      api(`/items/hoa_organizations/${o.id}`, { method: "PATCH", body: { [LATE_FEE_HISTORY.field]: [entry] } })
    );
  }

  return { changes };
}
