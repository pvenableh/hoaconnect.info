/**
 * Phase 6's one schema change (package 6.1a, docs/spec-fund-routing.md §9).
 * The command is scripts/add-fund-routing-fields.ts; this is the work, taking
 * the Directus client as an argument so tests run it against a fake one.
 *
 *   hoa_organizations.governing_law         choice fl_718 / fl_719 / fl_720 / other (§3).
 *   hoa_organizations.governing_law_detail  json: { turned_over, set_at, set_by }.
 *   hoa_organizations.fund_routing          sweep (default) / routed.
 *   hoa_organizations.fund_routing_from     timestamp: when routing was switched on.
 *   payout_accounts (new)          A bank account on the community's Stripe account.
 *   finance_funds.payout_account   Where the fund's money goes.
 *   stripe_payouts.payout_account, route_key, route_lines   A routed payout.
 *   payment_transactions.available_on       When Stripe's balance has the money.
 *   route_runs (new)               One day's plan for one community.
 *
 * And the data write of §3.2 (Decided 11): 1033 Lenox and payments-test follow
 * `fl_718`, set only where `governing_law` is empty.
 *
 * Idempotent: every step reads what is there first and skips what exists, so a
 * run stopped part way (Directus answers 503 "Under pressure" at times) is
 * finished by running it again. A dry run makes GET requests only. Nothing is
 * written if a field is there as another type, a relation's target is missing,
 * or a policy already names a new collection. The two new collections carry
 * `organization` and are server token only: no permission row is made for them.
 * The fields in SHUT_FIELDS are written by the app's server only, so no
 * non-admin create, update or share rule may grant them
 * (core/shared/roles/admin-shut-fields.ts).
 */
import { ADMIN_SHUT_FIELDS } from "../../core/shared/roles/admin-shut-fields";

export interface FundRoutingApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface FundRoutingOptions {
  api: FundRoutingApi;
  apply: boolean;
  log?: (line: string) => void;
}

export interface FundRoutingResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export const SERVER_ONLY_COLLECTIONS: readonly string[] = ["payout_accounts", "route_runs"];

/**
 * New fields on existing collections that only the server writes. `stripe_payouts`
 * needs no entry: it is server token only. `available_on` is not in §9's list: it
 * is Stripe's fact, and the daily job counts money by it.
 */
export const SHUT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  hoa_organizations: ["governing_law", "governing_law_detail", "fund_routing", "fund_routing_from"],
  finance_funds: ["payout_account"],
  payment_transactions: ["available_on"],
};

/** The communities §3.2 names, and the law each one follows. */
export const LAW_WRITES: ReadonlyArray<{ slug: string; law: string }> = [
  { slug: "1033-lenox", law: "fl_718" },
  { slug: "payments-test", law: "fl_718" },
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
    collection: "payout_accounts",
    icon: "account_balance",
    note: "A bank account on the community's own Stripe account that payouts can go to (spec-fund-routing §4.1). Server token only.",
    fields: () => [
      organization(),
      // Stripe's ids are unique everywhere, so this is unique per community too.
      str("stripe_external_account_id", "ba_…", 255, { unique: true }),
      str("last4", "Last 4 of the account number.", 4),
      str("bank_name", "The bank's name."),
      flag("is_default", "Stripe's default account for its currency."),
      pick("status", "Waiting for Stripe, in use, refused a payout, or removed.", [["pending", "Waiting for Stripe"], ["active", "Active"], ["failing", "Failing"], ["removed", "Removed"]], "pending"),
      longText("failure_message", "Why the last payout to it failed."),
      m2o("bank_account", "bank_accounts", "The same account in the bank feed."),
      flag("livemode", "Live Stripe, not test."),
      m2o("created_by", "directus_users", "Who added it."),
      dateCreated(),
      stamp("removed_at", "When it was removed."),
    ],
  },
  {
    collection: "route_runs",
    icon: "route",
    note: "One day's plan of routed payouts for a community, written before anything is sent (spec-fund-routing §4.7). Server token only.",
    fields: () => [
      organization(),
      date("run_date", "The day planned."),
      str("run_key", "<organization>:<day>:<n>", 255, { unique: true }),
      integer("available_cents", "The Stripe balance available when planned, in cents."),
      json("plan", "{ routes, carried, unmapped, notOurs }"),
      json("problems", "What the plan could not do."),
      pick("status", "How far the run got.", [["planned", "Planned"], ["sent", "Sent"], ["partial", "Partly sent"], ["held", "Held"], ["dry", "Dry run"]], "planned"),
      dateCreated(),
    ],
  },
];

export const NEW_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  {
    collection: "hoa_organizations",
    fields: () => [
      pick("governing_law", "The law the community follows. Written only by the app's server routes.", [
        ["fl_718", "Florida · Condominium (Chapter 718)"],
        ["fl_719", "Florida · Cooperative (Chapter 719)"],
        ["fl_720", "Florida · Homeowners' association (Chapter 720)"],
        ["other", "Another state"],
      ]),
      json("governing_law_detail", "{ turned_over, set_at, set_by }. Written only by the app's server routes."),
      pick("fund_routing", "How each fund's money reaches its bank account. Set by the platform operator only.", [["sweep", "Guided sweep"], ["routed", "Routed payouts"]], "sweep"),
      stamp("fund_routing_from", "When routed payouts were switched on. Set by the operator's switch."),
    ],
  },
  { collection: "finance_funds", fields: () => [m2o("payout_account", "payout_accounts", "Where this fund's money goes. Written only by the app's server routes.")] },
  {
    collection: "stripe_payouts",
    fields: () => [
      m2o("payout_account", "payout_accounts", "The account a routed payout went to."),
      str("route_key", "route:<organization>:<day>:<account>", 255, { unique: true }),
      json("route_lines", "[{ fund, cents }]: what a routed payout carries."),
    ],
  },
  { collection: "payment_transactions", fields: () => [date("available_on", "When the money is in the Stripe balance, from the balance transaction.")] },
];

// ── The run ──────────────────────────────────────────────────────────────────

export async function runFundRoutingFields({ api, apply, log = console.log }: FundRoutingOptions): Promise<FundRoutingResult> {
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

  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });

  // ── Data: the law two communities follow ───────────────────────────────────
  log("\n📝 Data");
  // Before the field exists it cannot be asked for, and every value is empty.
  const hasLaw = !!fieldOf("hoa_organizations", "governing_law");
  const wanted = encodeURIComponent(JSON.stringify({ slug: { _in: LAW_WRITES.map((w) => w.slug) } }));
  const orgs = await list(`/items/hoa_organizations?filter=${wanted}&fields=id,name,slug${hasLaw ? ",governing_law" : ""}&limit=-1`);
  for (const { slug, law } of LAW_WRITES) {
    const org = orgs.find((o) => o.slug === slug);
    if (!org) skip(`no community with slug ${slug}: governing_law not set`);
    else if (org.governing_law) skip(`${org.name} (${slug}) already follows ${org.governing_law}`);
    else {
      await change(`set governing_law = ${law} on ${org.name} (${slug})`, () =>
        api(`/items/hoa_organizations/${org.id}`, { method: "PATCH", body: { governing_law: law } }),
      );
    }
  }

  return { changes };
}
