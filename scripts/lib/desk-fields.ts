/**
 * Phase 4's one schema, data and permission change (package 4.1,
 * docs/spec-payments-desk.md §3.1, with the 4.0b §17–§20 and 4.0c §21 fields).
 * The command is scripts/add-desk-fields.ts; this is the work, taking the
 * Directus client as an argument so tests run it against a fake one.
 *
 * Idempotent: every step reads what is there first and skips what exists. A dry
 * run makes GET requests only.
 */
import { LEGACY } from "../../core/shared/billing/split";
import { responsibleLink, type BillableLink } from "../../core/shared/billing/engine";
import { fieldsWithout } from "../../core/shared/roles/admin-file-fields";
import { ADMIN_SHUT_FIELDS } from "../../core/shared/roles/admin-shut-fields";

export interface DeskApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }): Promise<any>;
}

export interface DeskOptions {
  api: DeskApi;
  apply: boolean;
  log?: (line: string) => void;
}

export const HOA_ADMIN_POLICY = "HOA Admin";
export const MANAGER_ROLE = "Property Manager";

/** Money the Property Manager's policies must read none of (D-51): every money read is a route. */
export const MONEY_READ_COLLECTIONS: readonly string[] = [
  "payment_transactions",
  "payment_allocations",
  "payment_requests",
  "payment_deposits",
  "stripe_payouts",
  "bank_accounts",
  "bank_transactions",
  "money_approvals",
  "finance_funds",
  "books_openings",
  "opening_adjustments",
];

/** New collections no Directus policy may name. */
export const SERVER_ONLY_COLLECTIONS: readonly string[] = ["stripe_payouts", "books_openings", "opening_adjustments"];

/**
 * A rule that opens only the caller's own rows. The Property Manager role also
 * carries the HOA Member policy, which lets a person read their own charges and
 * payments as an owner; that is not a money read around the routes.
 */
export function ownRowsOnly(filter: unknown): boolean {
  const own = JSON.stringify({ member: { user: { _eq: "$CURRENT_USER" } } });
  const f = filter as Record<string, unknown> | null | undefined;
  if (!f) return false;
  const one = Array.isArray(f._and) && f._and.length === 1 && Object.keys(f).length === 1 ? f._and[0] : f;
  return JSON.stringify(one) === own;
}

// ── Field shapes ─────────────────────────────────────────────────────────────

type Pairs = ReadonlyArray<readonly [string, string]>;
const choiceList = (pairs: Pairs) => pairs.map(([value, text]) => ({ value, text }));

interface FieldSpec {
  field: string;
  type: string;
  schema?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  relation?: { to: string; onDelete: "SET NULL" | "CASCADE" };
}

const nullable = { is_nullable: true };
const text = (field: string, note: string, max = 255): FieldSpec => ({
  field,
  type: "string",
  schema: { ...nullable, max_length: max },
  meta: { interface: "input", width: "half", note },
});
const longText = (field: string, note: string, required = false): FieldSpec => ({
  field,
  type: "text",
  schema: { is_nullable: !required },
  meta: { interface: "input-multiline", width: "full", note, ...(required ? { required: true } : {}) },
});
const money = (field: string, note: string): FieldSpec => ({
  field,
  type: "decimal",
  schema: { ...nullable, numeric_precision: 12, numeric_scale: 2 },
  meta: { interface: "input", width: "half", note },
});
const decimal = (field: string, precision: number, note: string): FieldSpec => ({
  ...money(field, note),
  schema: { ...nullable, numeric_precision: precision, numeric_scale: 2 },
});
const integer = (field: string, note: string): FieldSpec => ({ field, type: "integer", schema: nullable, meta: { interface: "input", width: "half", note } });
const date = (field: string, note: string): FieldSpec => ({ field, type: "date", schema: nullable, meta: { interface: "datetime", width: "half", note } });
const stamp = (field: string, note: string): FieldSpec => ({ field, type: "timestamp", schema: nullable, meta: { interface: "datetime", width: "half", note } });
const flag = (field: string, note: string, dflt = false): FieldSpec => ({
  field,
  type: "boolean",
  schema: { is_nullable: false, default_value: dflt },
  meta: { interface: "boolean", special: ["cast-boolean"], width: "half", note },
});
const json = (field: string, note: string): FieldSpec => ({
  field,
  type: "json",
  schema: nullable,
  meta: { interface: "input-code", options: { language: "json" }, special: ["cast-json"], note },
});
const pick = (field: string, note: string, pairs: Pairs, extra: { default?: string; required?: boolean } = {}): FieldSpec => ({
  field,
  type: "string",
  schema: { is_nullable: !extra.required && extra.default === undefined, ...(extra.default === undefined ? {} : { default_value: extra.default }) },
  meta: { interface: "select-dropdown", display: "labels", width: "half", note, options: { choices: choiceList(pairs) }, ...(extra.required ? { required: true } : {}) },
});
const m2o = (field: string, to: string, note: string, onDelete: "SET NULL" | "CASCADE" = "SET NULL", required = false): FieldSpec => ({
  field,
  type: "uuid",
  schema: { is_nullable: !required },
  meta: {
    interface: to === "directus_files" ? "file" : "select-dropdown-m2o",
    ...(to === "directus_users" ? { display: "user" } : { display: "related-values" }),
    ...(to === "directus_files" ? { special: ["file"] } : {}),
    width: "half",
    note,
    ...(required ? { required: true } : {}),
  },
  relation: { to, onDelete },
});
const organization = () => m2o("organization", "hoa_organizations", "The community.", "CASCADE", true);
const created = (): FieldSpec => ({
  field: "date_created",
  type: "timestamp",
  meta: { special: ["date-created"], interface: "datetime", readonly: true, width: "half" },
});

const NEW_COLLECTIONS: ReadonlyArray<{ collection: string; icon: string; note: string; fields: () => FieldSpec[] }> = [
  {
    collection: "stripe_payouts",
    icon: "account_balance",
    note: "Stripe payouts to a community's bank (spec-payments-desk §7.2). Server token only.",
    fields: () => [
      organization(),
      { ...text("stripe_payout_id", "po_…"), schema: { is_nullable: false, is_unique: true, max_length: 255 } },
      text("stripe_account", "The connected account."),
      money("amount", "What reached the bank."),
      pick("status", "Stripe's status.", [["pending", "Pending"], ["in_transit", "In transit"], ["paid", "Paid"], ["failed", "Failed"], ["canceled", "Canceled"]]),
      date("arrival_date", "When Stripe expects it to arrive."),
      flag("automatic", "Made by Stripe's schedule.", true),
      text("destination_last4", "Last 4 of the receiving account.", 4),
      m2o("bank_account", "bank_accounts", "The community's account that received it."),
      money("gross", "Charges in the payout."),
      money("fees", "Stripe fees."),
      money("refunds", "Refunds."),
      money("other", "Anything else."),
      json("items", "The balance transactions in it."),
      stamp("items_read_at", "When the items were read from Stripe."),
      longText("failure_message", "Why it failed."),
      flag("livemode", "Live Stripe, not test."),
      m2o("bank_transaction", "bank_transactions", "The bank line it matched."),
      created(),
    ],
  },
  {
    collection: "books_openings",
    icon: "flag",
    note: "A community's opening balances (spec-payments-desk §21.2). One row per community. Server token only.",
    fields: () => [
      { ...organization(), schema: { is_nullable: false, is_unique: true } },
      pick("state", "Draft until opened.", [["draft", "Draft"], ["open", "Open"]], { default: "draft" }),
      json("statement_lines", "[{ bankAccountId, label, mask, endingCents, unclearedCents, inTransitCents }]"),
      money("statement_total", "Σ (ending − uncleared + in transit)."),
      json("fund_lines", "[{ fundId, cents }]: each fund's opening cash as entered."),
      money("under_review_opening", "The under-review line as opened: total less the fund lines."),
      json("files", "File ids of the statements."),
      longText("note", "A note."),
      stamp("opened_at", "When it was opened."),
      m2o("opened_by", "directus_users", "Who opened it."),
      m2o("created_by", "directus_users", "Who started it."),
      created(),
    ],
  },
  {
    collection: "opening_adjustments",
    icon: "tune",
    note: "A CPA-confirmed change to the opening balances (spec-payments-desk §21.4). Server token only.",
    fields: () => [
      organization(),
      pick("kind", "What it changes.", [["fund", "Fund"], ["statement", "Statement total"], ["owner", "Owner balance"]], { required: true }),
      m2o("fund", "finance_funds", "For fund and owner."),
      { ...money("amount", "Signed: + into the fund, the change to the total, or what the owner owes."), schema: { is_nullable: false, numeric_precision: 12, numeric_scale: 2 } },
      money("fees_amount", "Of an old owner balance, the late fees, interest or costs."),
      m2o("member", "hoa_members", "For owner."),
      m2o("unit", "hoa_units", "For owner."),
      integer("year", "The year the CPA confirmed."),
      longText("reason", "Why.", true),
      m2o("document", "directus_files", "The CPA's letter, schedule or workpaper.", "SET NULL"),
      pick("status", "Where it is.", [["proposed", "Proposed"], ["posted", "Posted"], ["rejected", "Rejected"], ["withdrawn", "Withdrawn"]], { default: "proposed" }),
      m2o("approval", "money_approvals", "The board's approval."),
      m2o("requested_by", "directus_users", "Who proposed it."),
      stamp("posted_at", "When it was posted."),
      json("posted_rows", "{ chargeIds?, transactionId? }"),
      { ...text("client_key", "Replay key."), schema: { is_nullable: true, is_unique: true, max_length: 255 } },
      created(),
    ],
  },
];

/** New fields on collections that exist, in the spec's order. */
const NEW_FIELDS: ReadonlyArray<{ collection: string; fields: () => FieldSpec[] }> = [
  { collection: "hoa_units", fields: () => [decimal("dues_rate", 10, "Monthly dues for this unit")] },
  {
    collection: "payment_schedules",
    fields: () => [
      pick("split_method", "How much each unit owes.", [["equal", "Equal"], ["unit_rate", "Each unit's rate"], ["percent_interest", "Percentage interest"]]),
      pick("co_owner_split", "Who in the unit pays it.", [["primary", "Primary owner"], ["ownership", "Every owner by share"]], { default: "primary" }),
      { field: "schedule_group", type: "uuid", schema: nullable, meta: { interface: "input", width: "half", note: "The wizard's set of per-fund schedules." } },
      integer("fund_share_bps", "A unit-rate group's share for this fund, in basis points."),
      m2o("created_by", "directus_users", "Who made it."),
      json("metadata", "split_told: the periods the Treasurer was told a unit was skipped."),
    ],
  },
  {
    collection: "payment_transactions",
    fields: () => [
      decimal("fee_refunded", 10, "Fee given back by refunds."),
      m2o("payout", "stripe_payouts", "The Stripe payout it arrived in."),
      m2o("unit", "hoa_units", "The home it is for; empty when several, or not known."),
      flag("unidentified", "Received, nobody named yet."),
      stamp("assigned_at", "When a payer was named."),
      m2o("assigned_by", "directus_users", "Who named them."),
    ],
  },
  {
    collection: "money_approvals",
    fields: () => [
      m2o("member", "hoa_members", "For a credit."),
      m2o("transaction", "payment_transactions", "For a refund."),
      json("lines", "Refund lines."),
      stamp("executed_at", "When it was carried out."),
      json("execution", "{ stripeRefundId?, transactionId?, error?, attempts }"),
      m2o("opening_adjustment", "opening_adjustments", "For an opening adjustment."),
    ],
  },
  { collection: "bank_transactions", fields: () => [m2o("payout", "stripe_payouts", "The Stripe payout on this line.")] },
  {
    collection: "hoa_organizations",
    fields: () => [
      decimal("late_fee_percent", 5, "The percent part of “greater of”."),
      flag("interest_enabled", "Charge interest on late balances."),
      decimal("interest_rate", 5, "Percent a year, simple."),
      json("interest_rate_history", '[{ from: "YYYY-MM-DD", rate }]'),
      pick("collection_rules_preset", "The preset last applied.", [["fl_condo", "Florida condominium"], ["fl_hoa", "Florida HOA"]]),
      date("books_start_date", "First day of this community's books in HOA Connect"),
    ],
  },
  { collection: "finance_funds", fields: () => [text("accounting_class", "Class name in your books", 100)] },
];

/** Choices to add; `exact` sets the list to these, in this order. */
const CHOICES: ReadonlyArray<{ collection: string; field: string; choices: Pairs; exact?: boolean }> = [
  {
    collection: "payment_requests",
    field: "request_type",
    choices: [["fine", "Fine"], ["interest", "Interest"], ["collection_cost", "Collection cost"], ["balance_forward", "Balance forward"]],
  },
  { collection: "payment_requests", field: "source", choices: [["bulk", "Bulk"], ["violation", "Violation"], ["interest", "Interest"], ["opening", "Opening balance"]] },
  { collection: "money_approvals", field: "kind", choices: [["credit", "Credit"], ["refund", "Refund"], ["opening", "Opening balance"]] },
  { collection: "bank_transactions", field: "match_kind", choices: [["payout", "Payout"]] },
  { collection: "hoa_organizations", field: "late_fee_kind", choices: [["greater_of", "Greater of flat or percent"]] },
  {
    collection: "hoa_organizations",
    field: "allocation_order",
    exact: true,
    choices: [["due_date_then_type", "Oldest first, then by type"], ["due_date_only", "Oldest first"], ["fees_last", "Fees last"], ["interest_first", "Interest first"]],
  },
];

// ── The run ──────────────────────────────────────────────────────────────────

export interface DeskResult {
  /** Writes made, or that would be made. */
  changes: string[];
}

export async function runDeskFields({ api, apply, log = console.log }: DeskOptions): Promise<DeskResult> {
  const changes: string[] = [];
  const change = async (what: string, done: string, run: () => Promise<unknown>) => {
    changes.push(what);
    if (!apply) return log(`   🔎 would ${what}`);
    await run();
    log(`   ✅ ${done}`);
  };
  const skip = (what: string) => log(`   ⏭️  ${what}`);
  const list = async (path: string): Promise<any[]> => (await api(path)) ?? [];
  const items = (collection: string, fields: string[], filter?: unknown) =>
    list(`/items/${collection}?fields=${fields.join(",")}&limit=-1${filter ? `&filter=${encodeURIComponent(JSON.stringify(filter))}` : ""}`);
  const idOf = (v: any): string | null => (v == null ? null : typeof v === "object" ? String(v.id) : String(v));

  // ── What is there ──────────────────────────────────────────────────────────
  const collections = new Set((await list("/collections")).map((c) => c.collection));
  const fieldRows = await list("/fields");
  const fieldOf = (c: string, f: string) => fieldRows.find((r) => r.collection === c && r.field === f);
  const hasField = (c: string, f: string) => !!fieldOf(c, f);
  const fieldsOf = (c: string): string[] => fieldRows.filter((r) => r.collection === c).map((r) => r.field);
  const relations = await list("/relations");
  const hasRelation = (c: string, f: string) => relations.some((r) => r.collection === c && r.field === f && r.related_collection);

  const policies = await list("/policies?fields=id,name&limit=-1");
  const adminPolicy = policies.find((p) => p.name === HOA_ADMIN_POLICY);
  if (!adminPolicy) throw new Error(`No "${HOA_ADMIN_POLICY}" policy found`);

  // ── Property Manager reads no money (before any write) ─────────────────────
  log("\n🔎 Property Manager money reads (D-51)");
  const roles = await list(`/roles?filter=${encodeURIComponent(JSON.stringify({ name: { _eq: MANAGER_ROLE } }))}&fields=id,name`);
  if (!roles[0]) throw new Error(`No "${MANAGER_ROLE}" role found`);
  const access = await list("/access?fields=role,user,policy&limit=-1");
  const managerPolicies = [
    ...new Set(access.filter((a) => idOf(a.role) === String(roles[0].id) || (!a.role && !a.user)).map((a) => idOf(a.policy)!)),
  ];
  if (!managerPolicies.length) throw new Error(`The ${MANAGER_ROLE} role has no policy: nothing to assert`);
  const policyName = (id: string) => policies.find((p) => p.id === id)?.name ?? id;
  const reads = (
    await list(
      `/permissions?filter=${encodeURIComponent(
        JSON.stringify({ _and: [{ policy: { _in: managerPolicies } }, { action: { _eq: "read" } }, { collection: { _in: [...MONEY_READ_COLLECTIONS] } }] })
      )}&fields=id,policy,collection,action,permissions&limit=-1`
    )
  ).filter((r) => r.action === "read" && MONEY_READ_COLLECTIONS.includes(r.collection) && managerPolicies.includes(idOf(r.policy)!));
  for (const r of reads) {
    log(`   · ${policyName(idOf(r.policy)!)}: read ${r.collection} (#${r.id})${ownRowsOnly(r.permissions) ? " — own rows only, allowed" : ""}`);
  }
  const around = reads.filter((r) => !ownRowsOnly(r.permissions));
  if (around.length) {
    throw new Error(
      `Stopped: the Property Manager role can read money around the routes (permission ${around.map((r) => `#${r.id} ${r.collection}`).join(", ")}). Remove it, then run again.`
    );
  }
  log(`   ✅ no money reads beyond a person's own rows (${managerPolicies.length} policies checked)`);

  // ── Collections and fields ─────────────────────────────────────────────────
  const ensureField = async (collection: string, spec: FieldSpec) => {
    const { relation, ...body } = spec;
    if (hasField(collection, spec.field)) skip(`${collection}.${spec.field} exists`);
    else await change(`create ${collection}.${spec.field} (${spec.type})`, `created ${collection}.${spec.field}`, () => api(`/fields/${collection}`, { method: "POST", body }));
    if (!relation) return;
    if (hasRelation(collection, spec.field)) return;
    await change(
      `relate ${collection}.${spec.field} → ${relation.to} (${relation.onDelete})`,
      `related ${collection}.${spec.field} → ${relation.to}`,
      () =>
        api("/relations", {
          method: "POST",
          body: { collection, field: spec.field, related_collection: relation.to, meta: { sort_field: null }, schema: { on_delete: relation.onDelete } },
        })
    );
  };

  log("\n📁 New collections");
  for (const c of NEW_COLLECTIONS) {
    if (collections.has(c.collection)) skip(`collection ${c.collection} exists`);
    else {
      await change(`create collection ${c.collection}`, `created collection ${c.collection}`, () =>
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
  // Fields after every new collection exists: they point at one another.
  for (const c of NEW_COLLECTIONS) {
    log(`\n📁 ${c.collection}`);
    for (const f of c.fields()) await ensureField(c.collection, f);
  }
  for (const group of NEW_FIELDS) {
    log(`\n📁 ${group.collection}`);
    for (const f of group.fields()) await ensureField(group.collection, f);
  }

  log("\n📁 Choices and nullability");
  for (const c of CHOICES) {
    const field = fieldOf(c.collection, c.field);
    if (!field) throw new Error(`${c.collection}.${c.field} does not exist: cannot set its choices`);
    const have = (field.meta?.options?.choices ?? []) as Array<{ value: string; text: string }>;
    const values = have.map((h) => h.value);
    const missing = c.choices.filter(([v]) => !values.includes(v));
    const want = c.exact ? choiceList(c.choices) : [...have, ...choiceList(missing)];
    const same = want.map((w) => w.value).join() === values.join();
    if (same) {
      skip(`${c.collection}.${c.field} has every choice`);
      continue;
    }
    const what = c.exact
      ? `set ${c.collection}.${c.field} choices to ${want.map((w) => w.value).join(", ")} (was ${values.join(", ") || "none"})`
      : `add ${missing.map(([v]) => v).join(", ")} to ${c.collection}.${c.field}`;
    await change(what, `set ${c.collection}.${c.field} choices`, () =>
      api(`/fields/${c.collection}/${c.field}`, { method: "PATCH", body: { meta: { options: { ...(field.meta?.options ?? {}), choices: want } } } })
    );
  }
  const memberField = fieldOf("payment_transactions", "member");
  if (!memberField) throw new Error("payment_transactions.member does not exist");
  if (memberField.schema?.is_nullable === false) {
    await change("make payment_transactions.member nullable", "payment_transactions.member is nullable", () =>
      api("/fields/payment_transactions/member", { method: "PATCH", body: { schema: { is_nullable: true }, meta: { required: false } } })
    );
  } else skip("payment_transactions.member is already nullable");

  // ── Data ───────────────────────────────────────────────────────────────────
  log("\n🧮 Schedules: split_method and co_owner_split from amount_source");
  const hasSplit = hasField("payment_schedules", "split_method");
  const schedules = await items("payment_schedules", ["id", "title", "amount_source", ...(hasSplit ? ["split_method"] : [])]);
  const unsplit = schedules.filter((s) => !s.split_method);
  if (!unsplit.length) skip("every schedule has a split method");
  for (const s of unsplit) {
    const to = LEGACY[s.amount_source ?? "fixed"] ?? LEGACY.fixed!;
    await change(`set schedule ${s.id} "${s.title ?? ""}" (${s.amount_source ?? "fixed"}) to ${to.split_method} / ${to.co_owner_split}`, `set schedule ${s.id}`, () =>
      api(`/items/payment_schedules/${s.id}`, { method: "PATCH", body: { ...to } })
    );
  }

  log("\n🏠 Charges and payments with no unit (counted per community; rows that cannot be placed are listed)");
  const orgs = await items("hoa_organizations", ["id", "name", "slug", "folder"]);
  const orgLabel = (id: string | null) => {
    const org = orgs.find((o) => String(o.id) === id);
    return org?.slug || org?.name || id || "no community";
  };
  const placements = new Map<string | null, { charges: Array<[string, string]>; payments: Array<[string, string]> }>();
  const placementsOf = (id: string | null) => {
    if (!placements.has(id)) placements.set(id, { charges: [], payments: [] });
    return placements.get(id)!;
  };
  const linkRows = await items("hoa_member_units", ["member_id", "unit_id", "start_date", "end_date", "is_primary_unit", "member_type", "status"]);
  const links: BillableLink[] = linkRows
    .filter((l) => l.status !== "archived" && idOf(l.member_id) && idOf(l.unit_id))
    .map((l) => ({
      member: idOf(l.member_id)!,
      unit: idOf(l.unit_id)!,
      start_date: l.start_date,
      end_date: l.end_date,
      is_primary_unit: l.is_primary_unit,
      member_type: l.member_type,
    }));
  const charges = await items("payment_requests", ["id", "organization", "member", "unit", "due_date"]);
  const unitOfCharge = new Map<string, string>(charges.filter((c) => idOf(c.unit)).map((c) => [String(c.id), idOf(c.unit)!]));
  const unplacedCharges: string[] = [];
  for (const c of charges.filter((c) => !idOf(c.unit))) {
    const due = c.due_date?.slice(0, 10);
    const mine = links.filter(
      (l) => l.member === idOf(c.member) && (!due || ((!l.start_date || l.start_date.slice(0, 10) <= due) && (!l.end_date || l.end_date.slice(0, 10) >= due)))
    );
    const owned = mine.filter((l) => (l.member_type ?? "owner") === "owner");
    const pool = owned.length ? owned : mine;
    if (!due || !pool.length) {
      unplacedCharges.push(String(c.id));
      continue;
    }
    const unit = responsibleLink(pool).unit;
    unitOfCharge.set(String(c.id), unit);
    placementsOf(idOf(c.organization)).charges.push([String(c.id), unit]);
  }
  const hasTxUnit = hasField("payment_transactions", "unit");
  const transactions = await items("payment_transactions", ["id", "organization", ...(hasTxUnit ? ["unit"] : [])]);
  const allocations = await items("payment_allocations", ["transaction", "payment_request"]);
  const unitsOfTx = new Map<string, Set<string | null>>();
  for (const a of allocations) {
    const tx = idOf(a.transaction);
    const charge = idOf(a.payment_request);
    if (!tx || !charge) continue;
    if (!unitsOfTx.has(tx)) unitsOfTx.set(tx, new Set());
    unitsOfTx.get(tx)!.add(unitOfCharge.get(charge) ?? null);
  }
  const unplacedPayments: string[] = [];
  for (const t of transactions.filter((t) => !idOf(t.unit))) {
    const units = [...(unitsOfTx.get(String(t.id)) ?? [])];
    if (units.length !== 1 || !units[0]) {
      unplacedPayments.push(String(t.id));
      continue;
    }
    placementsOf(idOf(t.organization)).payments.push([String(t.id), units[0]]);
  }
  if (!placements.size) skip("nothing to place");
  for (const [org, { charges: chargeUnits, payments }] of placements) {
    const what = `${chargeUnits.length} charge(s) and ${payments.length} payment(s) for ${orgLabel(org)}`;
    await change(`set the unit on ${what}`, `set the unit on ${what}`, async () => {
      for (const [id, unit] of chargeUnits) await api(`/items/payment_requests/${id}`, { method: "PATCH", body: { unit } });
      for (const [id, unit] of payments) await api(`/items/payment_transactions/${id}`, { method: "PATCH", body: { unit } });
    });
  }
  if (unplacedCharges.length) log(`   ⚠️  ${unplacedCharges.length} charge(s) left with no unit: ${unplacedCharges.join(", ")}`);
  if (unplacedPayments.length) log(`   ⚠️  ${unplacedPayments.length} payment(s) left with no unit: ${unplacedPayments.join(", ")}`);

  log("\n🗂️  Records → Opening balances");
  for (const org of orgs) {
    const label = org.slug || org.name || org.id;
    const root = idOf(org.folder);
    if (!root) {
      log(`   ⚠️  ${label}: no library folder yet (pnpm backfill:storage makes it, with Opening balances)`);
      continue;
    }
    const childOf = async (parent: string, name: string) =>
      (await list(`/folders?filter=${encodeURIComponent(JSON.stringify({ parent: { _eq: parent } }))}&fields=id,name&limit=-1`)).find((f) => f.name === name)?.id as
        | string
        | undefined;
    const makeFolder = async (name: string, parent: string) => (await api("/folders", { method: "POST", body: { name, parent } })).id as string;
    let records = await childOf(root, "Records");
    if (records && (await childOf(records, "Opening balances"))) {
      skip(`${label}: Opening balances exists`);
      continue;
    }
    await change(
      `create ${records ? "" : "Records and "}Records/Opening balances for ${label}`,
      `created Records/Opening balances for ${label}`,
      async () => {
        records ??= await makeFolder("Records", root);
        await makeFolder("Opening balances", records);
      }
    );
  }

  // ── Permissions ────────────────────────────────────────────────────────────
  log(`\n🔒 Permissions (${HOA_ADMIN_POLICY})`);
  const touched = ["payment_schedules", "hoa_units", "hoa_organizations", "finance_funds", "payment_transactions", "bank_transactions", ...SERVER_ONLY_COLLECTIONS];
  const rules = await list(
    `/permissions?filter=${encodeURIComponent(JSON.stringify({ collection: { _in: touched } }))}&fields=id,policy,collection,action,fields&limit=-1`
  );
  const serverOnly = rules.filter((r) => SERVER_ONLY_COLLECTIONS.includes(r.collection));
  if (serverOnly.length) throw new Error(`Stopped: a policy names a server-only collection (permission ${serverOnly.map((r) => `#${r.id}`).join(", ")})`);
  skip(`no policy rows on ${SERVER_ONLY_COLLECTIONS.join(", ")}`);

  const adminRules = rules.filter((r) => idOf(r.policy) === adminPolicy.id);
  const scheduleWrites = adminRules.filter((r) => r.collection === "payment_schedules" && r.action !== "read");
  if (!scheduleWrites.length) skip("payment_schedules: no create, update or delete");
  for (const r of scheduleWrites) {
    await change(`remove ${r.action} on payment_schedules (#${r.id})`, `removed ${r.action} on payment_schedules (#${r.id})`, () =>
      api(`/permissions/${r.id}`, { method: "DELETE" })
    );
  }
  const reading = adminRules.filter((r) => r.collection === "payment_schedules" && r.action === "read");
  log(`   · payment_schedules read kept (${reading.map((r) => `#${r.id}`).join(", ") || "none"})`);
  for (const r of rules.filter((r) => r.collection === "payment_schedules" && r.action !== "read" && idOf(r.policy) !== adminPolicy.id)) {
    log(`   ⚠️  ${policyName(idOf(r.policy)!)} also has ${r.action} on payment_schedules (#${r.id}); left as is`);
  }

  // Field lists: shut the named fields, add the named ones. A rule with "*"
  // becomes the list of the collection's fields as they are once this has run.
  const newFieldNames = (c: string) => NEW_FIELDS.filter((g) => g.collection === c).flatMap((g) => g.fields().map((f) => f.field));
  for (const [collection, actions] of Object.entries(ADMIN_SHUT_FIELDS)) {
    for (const action of Object.keys(actions) as Array<"create" | "update">) {
      const { shut, add = [] } = actions[action]!;
      const rows = adminRules.filter((r) => r.collection === collection && r.action === action);
      if (!rows.length) {
        skip(`${collection} ${action}: no rule`);
        continue;
      }
      for (const r of rows) {
        const current: string[] = Array.isArray(r.fields) ? r.fields : r.fields ? String(r.fields).split(",") : [];
        const every = current.includes("*");
        const live = [...new Set([...fieldsOf(collection), ...newFieldNames(collection)])];
        const next = fieldsWithout([...(every ? live : current), ...add], shut);
        const before = every ? `* (${fieldsOf(collection).length} fields)` : `${current.length} fields`;
        if (!every && next.join() === [...current].sort().join()) {
          skip(`${collection} ${action} (#${r.id}): ${current.length} fields, already right`);
          continue;
        }
        const dropped = shut.filter((f) => (every ? live.includes(f) : current.includes(f)));
        const gained = add.filter((f) => !every && !current.includes(f));
        const detail = [dropped.length ? `${every ? "leaves out" : "loses"} ${dropped.join(", ")}` : "", gained.length ? `gains ${gained.join(", ")}` : ""].filter(Boolean).join("; ");
        await change(
          `set ${collection} ${action} (#${r.id}) fields: ${before} → ${next.length} fields${detail ? ` (${detail})` : ""}`,
          `set ${collection} ${action} (#${r.id}) fields`,
          () => api(`/permissions/${r.id}`, { method: "PATCH", body: { fields: next } })
        );
      }
    }
  }

  return { changes };
}
