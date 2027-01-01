/**
 * The transaction files schema script against an in-memory Directus: a dry run
 * only reads, one apply makes the two collections, a second finds nothing, a
 * conflict stops the run before any write, and no policy is made.
 */
import { describe, it, expect } from "vitest";
import { runTransactionFilesFields, SERVER_ONLY_COLLECTIONS, type TransactionFilesApi } from "../../scripts/lib/transaction-files-fields";

const EXISTING = ["hoa_organizations", "hoa_members", "bank_transactions", "bank_accounts", "bank_statement_imports", "past_helpers"];

function fake(over: { fields?: any[]; permissions?: any[] } = {}) {
  const db = {
    collections: EXISTING.map((collection) => ({ collection })),
    fields: [
      ...EXISTING.map((collection) => ({ collection, field: "id", type: "uuid" })),
      ...(over.fields ?? []),
    ] as any[],
    relations: [] as any[],
    permissions: (over.permissions ?? []) as any[],
  };
  const calls: string[] = [];
  const api: TransactionFilesApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const [route] = path.split("?");
    const body = init.body as any;
    calls.push(`${method} ${route}`);
    if (method === "GET") {
      if (route === "/policies") return [{ id: "p-root", name: "Administrator", admin_access: true }, { id: "p-admin", name: "HOA Admin", admin_access: false }];
      return (db as any)[route!.slice(1)];
    }
    const [, kind, a] = route!.split("/");
    if (kind === "collections") {
      db.collections.push({ collection: body.collection });
      db.fields.push({ collection: body.collection, field: "id", type: "uuid" });
    }
    if (kind === "fields" && method === "POST") db.fields.push({ ...body, collection: a });
    if (kind === "relations") db.relations.push(body);
    return null;
  };
  const writes = () => calls.filter((c) => !c.startsWith("GET "));
  return { db, api, writes };
}

const run = (api: TransactionFilesApi, apply: boolean, log: (l: string) => void = () => {}) => runTransactionFilesFields({ api, apply, log });

describe("add-transaction-files", () => {
  it("makes GET requests only on a dry run, and names what it would do", async () => {
    const { api, writes } = fake();
    const { changes } = await run(api, false);
    expect(writes()).toEqual([]);
    expect(changes).toContain("create collection transaction_files (no policy)");
    expect(changes).toContain("create collection transaction_file_rows (no policy)");
    expect(changes).toContain("create transaction_files.organization (uuid, not null)");
    expect(changes).toContain("create transaction_files.kind (string, not null, default other)");
    expect(changes).toContain("create transaction_file_rows.document (uuid, not null)");
  });

  it("applies once, then finds nothing to do", async () => {
    const { api, db, writes } = fake();
    await run(api, true);
    expect(db.collections.map((c) => c.collection)).toEqual(expect.arrayContaining([...SERVER_ONLY_COLLECTIONS]));
    expect(db.fields.find((f) => f.collection === "transaction_files" && f.field === "kind")).toMatchObject({ schema: { default_value: "other" } });
    const made = writes().length;

    const again = await run(api, true);
    expect(again.changes).toEqual([]);
    expect(writes()).toHaveLength(made);
  });

  it("keeps a file when its row goes, and drops the links with the file", async () => {
    const { api, db } = fake();
    await run(api, true);
    const onDelete = (collection: string, field: string) => db.relations.find((r) => r.collection === collection && r.field === field)?.schema.on_delete;
    expect(onDelete("transaction_file_rows", "row")).toBe("SET NULL");
    expect(onDelete("transaction_file_rows", "document")).toBe("CASCADE");
    expect(db.fields.find((f) => f.collection === "transaction_files" && f.field === "owners_see")).toMatchObject({ schema: { default_value: false } });
  });

  it("stops before any write when a field is there as another type", async () => {
    const { api, writes } = fake({ fields: [{ collection: "transaction_files", field: "file", type: "string" }] });
    await expect(run(api, true)).rejects.toThrow(/file exists as "string", expected "uuid"/);
    expect(writes()).toEqual([]);
  });

  it("makes no policy, and stops if a non-admin policy already names a new collection", async () => {
    const { api, writes } = fake();
    await run(api, true);
    expect(writes().some((w) => w.includes("/permissions") || w.includes("/policies"))).toBe(false);

    const held = fake({ permissions: [{ id: 9, policy: "p-admin", collection: "transaction_files", action: "read" }] });
    await expect(run(held.api, true)).rejects.toThrow(/transaction_files is server-only but HOA Admin has read on it \(permission #9\)/);
    expect(held.writes()).toEqual([]);
  });
});
