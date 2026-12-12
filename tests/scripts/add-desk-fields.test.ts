/**
 * scripts/lib/desk-fields.ts (package 4.1, docs/spec-payments-desk.md §3.1)
 * against a fake Directus: a dry run only reads and names every change, the
 * apply makes them, a second run finds nothing left, and a money read on the
 * Property Manager's policies stops it before any write.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { MONEY_READ_COLLECTIONS, ownRowsOnly, runDeskFields, type DeskApi } from "../../scripts/lib/desk-fields";
import { isRemovedAdminRule } from "../../scripts/lib/admin-scope-perms";

const OWN = { member: { user: { _eq: "$CURRENT_USER" } } };
const field = (collection: string, name: string, meta: Record<string, unknown> = {}, schema: Record<string, unknown> = { is_nullable: true }) => ({ collection, field: name, meta, schema });
const choice = (...values: string[]) => ({ options: { choices: values.map((v) => ({ value: v, text: v })) } });

interface Store {
  collections: any[];
  fields: any[];
  relations: any[];
  permissions: any[];
  folders: any[];
  items: Record<string, any[]>;
}

function store(): Store {
  const fields = [
    field("hoa_units", "id"),
    field("hoa_units", "unit_number"),
    field("hoa_units", "voting_weight"),
    ...["id", "amount_source", "title"].map((f) => field("payment_schedules", f)),
    ...["id", "unit"].map((f) => field("payment_requests", f)),
    field("payment_requests", "request_type", choice("monthly_dues", "late_fee")),
    field("payment_requests", "source", choice("manual")),
    field("payment_transactions", "id"),
    field("payment_transactions", "amount"),
    field("payment_transactions", "member", {}, { is_nullable: false }),
    field("money_approvals", "kind", choice("spend", "void", "waive", "move", "transfer")),
    field("bank_transactions", "match_kind", choice("none", "deposit")),
    field("hoa_organizations", "name"),
    field("hoa_organizations", "late_fee_kind", choice("flat", "percent")),
    field("hoa_organizations", "allocation_order", choice("due_date_then_type")),
    field("finance_funds", "id"),
  ];
  const perm = (id: number, policy: string, collection: string, action: string, extra: Record<string, unknown> = {}) => ({ id, policy, collection, action, fields: ["*"], permissions: null, ...extra });
  return {
    collections: [...new Set(fields.map((f) => f.collection))].map((collection) => ({ collection })),
    fields,
    relations: [],
    permissions: [
      perm(186, "p-admin", "payment_schedules", "create"),
      perm(187, "p-admin", "payment_schedules", "read"),
      perm(188, "p-admin", "payment_schedules", "update"),
      perm(189, "p-admin", "payment_schedules", "delete"),
      perm(79, "p-admin", "hoa_units", "create"),
      perm(80, "p-admin", "hoa_units", "update"),
      perm(148, "p-admin", "hoa_organizations", "create", { fields: ["id", "name", "late_fee_enabled", "late_fee_amount", "allocation_order"] }),
      perm(98, "p-admin", "hoa_organizations", "update", {
        fields: ["id", "name", "late_fee_enabled", "late_fee_amount", "late_fee_kind", "late_fee_repeat", "late_fee_cap", "payment_grace_period_days", "allocation_order"],
      }),
      perm(192, "p-admin", "payment_transactions", "update"),
      perm(211, "p-member", "payment_requests", "read", { permissions: OWN }),
    ],
    folders: [{ id: "f-rec", parent: "root-a", name: "Records" }],
    items: {
      payment_schedules: [
        { id: "s-1", title: "Dues", amount_source: "ownership_pct" },
        { id: "s-2", title: "Rates", amount_source: "per_unit_rate" },
      ],
      hoa_member_units: [
        { member_id: "m-1", unit_id: "u-old", start_date: "2020-01-01", end_date: "2025-12-31", member_type: "owner" },
        { member_id: "m-1", unit_id: "u-1", start_date: "2026-01-01", is_primary_unit: true, member_type: "owner" },
      ],
      payment_requests: [
        { id: "c-1", organization: "o-a", member: "m-1", unit: null, due_date: "2026-03-01" },
        { id: "c-2", organization: "o-a", member: "m-9", unit: null, due_date: "2026-03-01" },
      ],
      payment_transactions: [
        { id: "t-1", organization: "o-a" },
        { id: "t-2", organization: "o-a" },
      ],
      payment_allocations: [{ transaction: "t-1", payment_request: "c-1" }],
      hoa_organizations: [
        { id: "o-a", slug: "lenox", folder: "root-a" },
        { id: "o-b", slug: "fresh", folder: null },
      ],
    },
  };
}

function fake(db: Store) {
  const writes: string[] = [];
  let seq = 0;
  const api: DeskApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const body = init.body as any;
    const url = new URL(path, "http://d");
    const [root, a, b] = url.pathname.slice(1).split("/");
    const filter = url.searchParams.get("filter") ? JSON.parse(url.searchParams.get("filter")!) : null;
    if (method !== "GET") writes.push(`${method} ${url.pathname}`);
    if (method === "GET") {
      if (root === "collections") return db.collections;
      if (root === "fields") return structuredClone(db.fields);
      if (root === "relations") return db.relations;
      if (root === "policies") return [{ id: "p-admin", name: "HOA Admin" }, { id: "p-pm", name: "Property Manager Policy" }, { id: "p-member", name: "HOA Member" }];
      if (root === "roles") return [{ id: "r-pm", name: "Property Manager" }];
      if (root === "access") return [{ role: "r-pm", user: null, policy: "p-pm" }, { role: "r-pm", user: null, policy: "p-member" }];
      if (root === "permissions") return db.permissions;
      if (root === "folders") return db.folders.filter((f) => f.parent === filter.parent._eq);
      if (root === "items") return structuredClone(db.items[a!] ?? []);
    }
    if (method === "POST" && root === "collections") return void db.collections.push({ collection: body.collection });
    if (method === "POST" && root === "fields") return void db.fields.push({ collection: a, field: body.field, meta: body.meta ?? {}, schema: body.schema ?? {} });
    if (method === "POST" && root === "relations") return void db.relations.push(body);
    if (method === "PATCH" && root === "fields") {
      const f = db.fields.find((x) => x.collection === a && x.field === b);
      Object.assign(f.meta, body.meta ?? {});
      Object.assign(f.schema, body.schema ?? {});
      return f;
    }
    if (method === "PATCH" && root === "items") return void Object.assign(db.items[a!]!.find((r) => r.id === b), body);
    if (method === "PATCH" && root === "permissions") return void Object.assign(db.permissions.find((p) => String(p.id) === a), body);
    if (method === "DELETE" && root === "permissions") return void (db.permissions = db.permissions.filter((p) => String(p.id) !== a));
    if (method === "POST" && root === "folders") {
      const made = { id: `f-${++seq}`, ...body };
      db.folders.push(made);
      return made;
    }
    throw new Error(`fake: ${method} ${path}`);
  };
  return { api, writes };
}

let db: Store;
let lines: string[];
beforeEach(() => {
  db = store();
  lines = [];
});
const run = (api: DeskApi, apply: boolean) => runDeskFields({ api, apply, log: (l) => lines.push(l) });

/** §3.1's table: every collection.field it adds. */
const FIELDS = [
  "hoa_units.dues_rate",
  ...["split_method", "co_owner_split", "schedule_group", "fund_share_bps", "created_by"].map((f) => `payment_schedules.${f}`),
  ...["fee_refunded", "payout", "unit", "unidentified", "assigned_at", "assigned_by"].map((f) => `payment_transactions.${f}`),
  ...["member", "transaction", "lines", "executed_at", "execution", "opening_adjustment"].map((f) => `money_approvals.${f}`),
  "bank_transactions.payout",
  ...["late_fee_percent", "interest_enabled", "interest_rate", "interest_rate_history", "collection_rules_preset", "books_start_date"].map((f) => `hoa_organizations.${f}`),
  "finance_funds.accounting_class",
  ...["organization", "stripe_payout_id", "bank_transaction"].map((f) => `stripe_payouts.${f}`),
  ...["organization", "state", "statement_lines", "statement_total", "fund_lines", "under_review_opening", "files", "note", "opened_at", "opened_by", "created_by"].map((f) => `books_openings.${f}`),
  ...["organization", "kind", "fund", "amount", "fees_amount", "member", "unit", "year", "reason", "document", "status", "approval", "requested_by", "posted_at", "posted_rows", "client_key"].map((f) => `opening_adjustments.${f}`),
];

describe("add-desk-fields", () => {
  it("dry run: reads only, and names every collection, field and choice", async () => {
    const d = fake(db);
    const { changes } = await run(d.api, false);
    expect(d.writes).toEqual([]);
    for (const c of ["stripe_payouts", "books_openings", "opening_adjustments"]) expect(changes).toContain(`create collection ${c}`);
    for (const f of FIELDS) expect(changes.some((c) => c.startsWith(`create ${f} (`)), f).toBe(true);
    expect(changes).toContain("add fine, interest, collection_cost, balance_forward to payment_requests.request_type");
    expect(changes).toContain("add bulk, violation, interest, opening to payment_requests.source");
    expect(changes).toContain("add credit, refund, opening to money_approvals.kind");
    expect(changes).toContain("add payout to bank_transactions.match_kind");
    expect(changes).toContain("add greater_of to hoa_organizations.late_fee_kind");
    expect(changes).toContain("make payment_transactions.member nullable");
  });

  it("apply: rewrites schedules, places homes, makes folders once and narrows the admin rules", async () => {
    await run(fake(db).api, true);
    expect(db.items.payment_schedules!.map((s) => [s.split_method, s.co_owner_split])).toEqual([["equal", "ownership"], ["unit_rate", "primary"]]);
    // The home held on the due date, then the payment's one home; what can't be placed is listed.
    expect(db.items.payment_requests!.map((c) => c.unit)).toEqual(["u-1", null]);
    expect(db.items.payment_transactions!.map((t) => t.unit ?? null)).toEqual(["u-1", null]);
    expect(lines.join("\n")).toContain("1 charge(s) left with no unit: c-2");
    expect(lines.join("\n")).toContain("1 payment(s) left with no unit: t-2");
    expect(db.folders.map((f) => [f.parent, f.name])).toEqual([["root-a", "Records"], ["f-rec", "Opening balances"]]);
    expect(lines.join("\n")).toContain("fresh: no library folder yet");

    const rule = (id: number) => db.permissions.find((p) => p.id === id);
    expect([186, 188, 189].map(rule)).toEqual([undefined, undefined, undefined]);
    expect(rule(187)).toBeDefined();
    for (const id of [79, 80]) expect(rule(id).fields).toEqual(["id", "unit_number", "voting_weight"]);
    // A create may not set what an update may not; only the update gains the returned-payment fee.
    expect(rule(148).fields).toEqual(["id", "name"]);
    expect(rule(98).fields).toEqual(["id", "name", "returned_payment_fee"]);
    for (const shut of ["unit", "unidentified", "assigned_at", "assigned_by", "fee_refunded", "payout"]) expect(rule(192).fields).not.toContain(shut);
    expect(rule(192).fields).toContain("member");

    const order = db.fields.find((f) => f.collection === "hoa_organizations" && f.field === "allocation_order");
    expect(order.meta.options.choices.map((c: any) => c.value)).toEqual(["due_date_then_type", "due_date_only", "fees_last", "interest_first"]);
    expect(db.fields.find((f) => f.field === "member" && f.collection === "payment_transactions").schema.is_nullable).toBe(true);
  });

  it("a second run finds nothing to change", async () => {
    await run(fake(db).api, true);
    const d = fake(db);
    const { changes } = await run(d.api, true);
    expect(changes).toEqual([]);
    expect(d.writes).toEqual([]);
  });

  it("stops before any write on a money read on the Property Manager's policies", async () => {
    for (const [policy, permissions] of [["p-pm", { organization: { _eq: "x" } }], ["p-member", null]] as const) {
      db = store();
      db.permissions.push({ id: 900, policy, collection: "finance_funds", action: "read", fields: ["*"], permissions });
      const d = fake(db);
      await expect(run(d.api, true)).rejects.toThrow(/#900 finance_funds/);
      expect(d.writes).toEqual([]);
    }
  });

  it("asserts every money collection of §3.1, and lets through only a person's own rows", () => {
    expect(MONEY_READ_COLLECTIONS).toHaveLength(11);
    for (const c of ["books_openings", "opening_adjustments"]) expect(MONEY_READ_COLLECTIONS).toContain(c);
    expect(ownRowsOnly(OWN)).toBe(true);
    expect(ownRowsOnly({ _and: [OWN] })).toBe(true);
    expect(ownRowsOnly({ _or: [OWN, { organization: { _nnull: true } }] })).toBe(false);
    expect(ownRowsOnly(null)).toBe(false);
  });

  it("stops when a policy names a server-only collection", async () => {
    db.permissions.push({ id: 901, policy: "p-admin", collection: "books_openings", action: "read", fields: ["*"], permissions: null });
    await expect(run(fake(db).api, false)).rejects.toThrow(/#901/);
  });

  it("setup:permissions does not give schedule writes back", () => {
    for (const action of ["create", "update", "delete"]) expect(isRemovedAdminRule("payment_schedules", action)).toBe(true);
    expect(isRemovedAdminRule("payment_schedules", "read")).toBe(false);
  });
});

describe("the app writes through routes", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : /\.(vue|ts)$/.test(n) ? [p] : [];
    });
  const app = files(join(__dirname, "../../app")).map((p) => [p, readFileSync(p, "utf8")] as const);

  it("no page or composable writes payment_schedules through Directus", () => {
    const direct = /useDirectusItems(<[^>]*>)?\(\s*["'`]payment_schedules/;
    expect(app.filter(([, src]) => direct.test(src)).map(([p]) => p)).toEqual([]);
  });

  it("the late-fee form saves through collection-rules", () => {
    const [, form] = app.find(([p]) => p.endsWith("Settings/PaymentSettingsForm.vue"))!;
    expect(form).toContain("/api/org/money/collection-rules");
    expect(form.slice(form.indexOf("updateOrganization("))).not.toMatch(/updateOrganization\([^)]*late_fee/s);
  });
});
