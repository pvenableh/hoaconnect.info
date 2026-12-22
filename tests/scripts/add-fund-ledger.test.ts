/**
 * The L.0 schema script against an in-memory Directus: a dry run only reads, one
 * apply makes everything, a second finds nothing to do, no permission row is
 * made, and the preflight stops before any write.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runFundLedgerFields, NEW_COLLECTIONS, SERVER_ONLY_COLLECTIONS, type FundLedgerApi } from "../../scripts/lib/fund-ledger-fields";

const EXISTING = [
  "hoa_organizations",
  "hoa_members",
  "hoa_units",
  "finance_funds",
  "bank_accounts",
  "bank_statement_imports",
  "payment_requests",
  "money_approvals",
  "directus_users",
  "directus_files",
];
const KIND_CHOICES = ["spend", "void", "waive"].map((v) => ({ value: v, text: v }));

function fake(over: { fields?: any[]; permissions?: any[] } = {}) {
  const db = {
    collections: EXISTING.map((collection) => ({ collection })),
    fields: [
      ...EXISTING.map((collection) => ({ collection, field: "id", type: "uuid" })),
      { collection: "money_approvals", field: "kind", type: "string", meta: { readonly: true, options: { choices: KIND_CHOICES } } },
      ...(over.fields ?? []),
    ] as any[],
    relations: [] as any[],
    permissions: (over.permissions ?? []) as any[],
  };
  const calls: string[] = [];
  const api: FundLedgerApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const [route] = path.split("?");
    const body = init.body as any;
    calls.push(`${method} ${route}`);
    if (method === "GET") {
      if (route === "/policies") return [{ id: "p-admin", name: "HOA Admin", admin_access: false }];
      return (db as any)[route!.slice(1)];
    }
    const [, kind, a, b] = route!.split("/");
    if (kind === "collections") {
      db.collections.push({ collection: body.collection });
      db.fields.push({ collection: body.collection, field: "id", type: "uuid" });
    }
    if (kind === "fields" && method === "POST") db.fields.push({ ...body, collection: a });
    if (kind === "fields" && method === "PATCH") db.fields.find((f) => f.collection === a && f.field === b).meta = body.meta;
    if (kind === "relations") db.relations.push(body);
    return null;
  };
  const writes = () => calls.filter((c) => !c.startsWith("GET "));
  return { db, api, calls, writes };
}

const run = (api: FundLedgerApi, apply: boolean) => runFundLedgerFields({ api, apply, log: () => {} });

describe("add-fund-ledger", () => {
  it("makes GET requests only on a dry run", async () => {
    const { api, calls, writes } = fake();
    const { changes } = await run(api, false);
    expect(calls.length).toBeGreaterThan(0);
    expect(writes()).toEqual([]);
    for (const collection of SERVER_ONLY_COLLECTIONS) expect(changes).toContain(`create collection ${collection} (no policy)`);
    expect(changes).toContain("create ledger_lines.amount_cents (bigInteger, not null)");
    expect(changes).toContain("create ledger_entries.source_key (string, not null, unique)");
    expect(changes).toContain("relate ledger_lines.entry → ledger_entries (on delete CASCADE)");
    expect(changes.some((c) => c.startsWith("add choice adjust, reopen"))).toBe(true);
  });

  it("applies once, then finds nothing to do", async () => {
    const { api, db } = fake();
    const first = await run(api, true);
    const second = await run(api, true);
    expect(first.changes.length).toBeGreaterThan(0);
    expect(second.changes).toEqual([]);
    const kind = db.fields.find((f) => f.collection === "money_approvals" && f.field === "kind");
    expect(kind.meta.options.choices.map((c: any) => c.value)).toEqual(["spend", "void", "waive", "adjust", "reopen"]);
  });

  it("makes no permission rows, and never writes an existing collection's rows or fields", async () => {
    const { api, db, calls } = fake();
    await run(api, true);
    expect(calls.filter((c) => c.includes("/permissions") && !c.startsWith("GET "))).toEqual([]);
    expect(calls.filter((c) => c.startsWith("POST /items") || c.startsWith("PATCH /items") || c.startsWith("DELETE"))).toEqual([]);
    expect(db.permissions).toEqual([]);
    // Fields land only on new collections, plus the one choice list on money_approvals.
    const touched = new Set(db.fields.filter((f) => f.field !== "id" && f.field !== "kind").map((f) => f.collection));
    for (const c of touched) expect(SERVER_ONLY_COLLECTIONS).toContain(c);
  });

  it("gives every community collection an organization, and makes the keyed ones unique", async () => {
    const { api, db } = fake();
    await run(api, true);
    for (const c of NEW_COLLECTIONS.map((c) => c.collection).filter((c) => c !== "jurisdiction_rules")) {
      expect(db.relations).toContainEqual(expect.objectContaining({ collection: c, field: "organization", related_collection: "hoa_organizations" }));
    }
    const unique = db.fields.filter((f) => f.schema?.is_unique).map((f) => `${f.collection}.${f.field}`);
    expect(unique.sort()).toEqual(["ledger_bank_checks.scope_key", "ledger_entries.source_key", "ledger_periods.scope_key", "ledger_years.scope_key"]);
  });

  it("stops before any write when a policy names a new collection", async () => {
    const { api, writes } = fake({ permissions: [{ id: 4, policy: "p-admin", collection: "ledger_lines", action: "update" }] });
    await expect(run(api, true)).rejects.toThrow("server-only");
    expect(writes()).toEqual([]);
  });

  it("stops before any write when a field has another type", async () => {
    const { api, writes } = fake({ fields: [{ collection: "ledger_entries", field: "period", type: "integer" }] });
    await expect(run(api, true)).rejects.toThrow('exists as "integer", expected "string"');
    expect(writes()).toEqual([]);
  });

  it("stops before any write when a relation's target key is not a uuid", async () => {
    const { api, db, writes } = fake();
    db.fields.find((f) => f.collection === "hoa_members" && f.field === "id").type = "integer";
    await expect(run(api, true)).rejects.toThrow("hoa_members.id");
    expect(writes()).toEqual([]);
  });
});

describe("data/jurisdiction-rules.json", () => {
  const rows: any[] = JSON.parse(readFileSync(resolve(process.cwd(), "data/jurisdiction-rules.json"), "utf8"));
  it("has the twelve Florida 718/720 rows, all marked confirm with counsel", () => {
    expect(rows).toHaveLength(12);
    expect(rows.every((r) => r.confirmed === "confirm_with_counsel")).toBe(true);
    expect(rows.filter((r) => r.rule === "report_tiers").map((r) => r.community_kind).sort()).toEqual(["condominium", "hoa"]);
  });
});
