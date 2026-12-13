/**
 * The PB.1 schema script against an in-memory Directus: a dry run only reads,
 * one apply makes everything, a second finds nothing to do, no policy is made
 * for the six collections, and the preflight stops before any write.
 */
import { describe, it, expect } from "vitest";
import { runPastBooksFields, SERVER_ONLY_COLLECTIONS, type PastBooksApi } from "../../scripts/lib/past-books-fields";
import { entryFor } from "#core/shared/export/collections";

const EXISTING = [
  "hoa_organizations",
  "bank_accounts",
  "bank_transactions",
  "directus_users",
  "directus_files",
  "hoa_financial_reports",
  "hoa_units",
  "hoa_members",
  "finance_funds",
  "hoa_vendors",
  "opening_adjustments",
];
const STATUS_CHOICES = ["active", "hidden", "disconnected"].map((v) => ({ value: v, text: v }));

function fake(over: { fields?: any[]; permissions?: any[] } = {}) {
  const db = {
    collections: EXISTING.map((collection) => ({ collection })),
    fields: [
      ...EXISTING.map((collection) => ({ collection, field: "id", type: "uuid" })),
      { collection: "bank_accounts", field: "status", type: "string", meta: { options: { choices: STATUS_CHOICES } } },
      { collection: "bank_transactions", field: "amount", type: "decimal" },
      { collection: "bank_transactions", field: "payout", type: "uuid" },
      ...(over.fields ?? []),
    ] as any[],
    relations: [] as any[],
    permissions: (over.permissions ?? []) as any[],
  };
  const calls: string[] = [];
  const api: PastBooksApi = async (path, init = {}) => {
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
    if (kind === "permissions" && method === "PATCH") db.permissions.find((p) => String(p.id) === a).fields = body.fields;
    return null;
  };
  const writes = () => calls.filter((c) => !c.startsWith("GET "));
  return { db, api, calls, writes };
}

const run = (api: PastBooksApi, apply: boolean) => runPastBooksFields({ api, apply, log: () => {} });

describe("add-past-books", () => {
  it("makes GET requests only on a dry run", async () => {
    const { api, calls, writes } = fake();
    const { changes } = await run(api, false);
    expect(calls.length).toBeGreaterThan(0);
    expect(writes()).toEqual([]);
    for (const collection of SERVER_ONLY_COLLECTIONS) expect(changes).toContain(`create collection ${collection} (no policy)`);
    expect(changes).toContain("create bank_transactions.source (string, not null, default plaid)");
    expect(changes).toContain("relate bank_row_lines.row → bank_transactions (on delete CASCADE)");
    expect(changes).toContain("relate opening_adjustments.past_year → past_years (on delete SET NULL)");
    expect(changes.some((c) => c.startsWith("add choice statements"))).toBe(true);
  });

  it("applies once, then finds nothing to do", async () => {
    const { api, db } = fake();
    const first = await run(api, true);
    const second = await run(api, true);
    expect(first.changes.length).toBeGreaterThan(0);
    expect(second.changes).toEqual([]);
    const status = db.fields.find((f) => f.collection === "bank_accounts" && f.field === "status");
    expect(status.meta.options.choices.map((c: any) => c.value)).toEqual(["active", "hidden", "disconnected", "statements"]);
    const unique = db.fields.filter((f) => f.schema?.is_unique).map((f) => `${f.collection}.${f.field}`);
    expect(unique).toEqual(["bank_statement_imports.client_key", "past_years.scope_key"]);
  });

  it("makes no policy rows on the new collections", async () => {
    const { api, db, calls } = fake();
    await run(api, true);
    expect(calls.filter((c) => c.includes("/permissions") && !c.startsWith("GET "))).toEqual([]);
    expect(db.permissions).toEqual([]);
  });

  it("gives every new collection an organization, and the full export only", async () => {
    const { api, db } = fake();
    await run(api, true);
    for (const collection of SERVER_ONLY_COLLECTIONS) {
      expect(db.relations).toContainEqual(expect.objectContaining({ collection, field: "organization", related_collection: "hoa_organizations" }));
      expect(entryFor(collection)?.tiers).toEqual(["full"]);
    }
    expect(entryFor("bank_transactions")?.tiers).toEqual(["full", "shareable"]);
  });

  it("closes the new bank fields to a write rule that would grant them", async () => {
    const { api, db } = fake({
      permissions: [
        { id: 1, policy: "p-admin", collection: "bank_transactions", action: "update", fields: ["*"] },
        { id: 2, policy: "p-admin", collection: "bank_transactions", action: "create", fields: ["amount", "source"] },
        { id: 3, policy: "p-admin", collection: "bank_transactions", action: "read", fields: ["*"] },
      ],
    });
    await run(api, true);
    expect(db.permissions[0].fields).toEqual(["id", "amount"]);
    expect(db.permissions[1].fields).toEqual(["amount"]);
    expect(db.permissions[2].fields).toEqual(["*"]);
  });

  it("stops before any write when a policy names a new collection", async () => {
    const { api, writes } = fake({ permissions: [{ id: 4, policy: "p-admin", collection: "bank_row_lines", action: "read", fields: ["*"] }] });
    await expect(run(api, true)).rejects.toThrow("server-only");
    expect(writes()).toEqual([]);
  });

  it("stops before any write when a field has another type", async () => {
    const { api, writes } = fake({ fields: [{ collection: "bank_transactions", field: "source", type: "integer" }] });
    await expect(run(api, true)).rejects.toThrow('exists as "integer", expected "string"');
    expect(writes()).toEqual([]);
  });

  it("stops before any write when a relation's target key is not a uuid", async () => {
    const { api, db, writes } = fake();
    db.fields.find((f) => f.collection === "hoa_units" && f.field === "id").type = "integer";
    await expect(run(api, true)).rejects.toThrow("hoa_units.id");
    expect(writes()).toEqual([]);
  });
});
