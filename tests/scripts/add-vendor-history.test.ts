/** The vendor history schema script against an in-memory Directus. */
import { describe, it, expect } from "vitest";
import { runVendorHistoryFields } from "../../scripts/lib/vendor-history-fields";
import type { TransactionFilesApi } from "../../scripts/lib/transaction-files-fields";

const EXISTING = ["hoa_organizations", "hoa_vendors", "hoa_projects", "bank_transactions", "payment_expenses"];

function fake(permissions: any[] = []) {
  const db: any = {
    collections: EXISTING.map((collection) => ({ collection })),
    fields: EXISTING.map((collection) => ({ collection, field: "id", type: "uuid" })),
    relations: [],
    permissions,
  };
  let status: any = { meta: { options: { choices: [{ text: "Active", value: "active" }] } } };
  const writes: string[] = [];
  const api: TransactionFilesApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const route = path.split("?")[0]!;
    const body = init.body as any;
    if (method === "GET") {
      if (route === "/policies") return [{ id: "p-admin", name: "HOA Admin", admin_access: false }];
      if (route === "/fields/hoa_vendors/status") return status;
      return db[route.slice(1)];
    }
    writes.push(`${method} ${route}`);
    const [, kind, a] = route.split("/");
    if (kind === "collections") {
      db.collections.push({ collection: body.collection });
      db.fields.push({ collection: body.collection, field: "id", type: "uuid" });
    }
    if (kind === "fields" && method === "POST") db.fields.push({ ...body, collection: a });
    if (kind === "fields" && method === "PATCH") status = { meta: { options: body.meta.options } };
    if (kind === "relations") db.relations.push(body);
    return null;
  };
  return { db, api, writes, choices: () => status.meta.options.choices.map((c: any) => c.value) };
}
const run = (api: TransactionFilesApi, apply: boolean) => runVendorHistoryFields({ api, apply, log: () => {} });

describe("add-vendor-history", () => {
  it("only reads on a dry run", async () => {
    const { api, writes } = fake();
    const { changes } = await run(api, false);
    expect(writes).toEqual([]);
    expect(changes).toContain("create collection vendor_records (no policy)");
    expect(changes).toContain("add the choice reference to hoa_vendors.status");
  });

  it("makes everything once, keeps the choices there were, and a second run changes nothing", async () => {
    const f = fake();
    await run(f.api, true);
    expect(f.choices()).toEqual(["active", "reference"]);
    expect(f.db.relations).toContainEqual(expect.objectContaining({ collection: "vendor_records", field: "vendor", related_collection: "hoa_vendors", schema: { on_delete: "CASCADE" } }));
    expect(f.db.relations).toContainEqual(expect.objectContaining({ collection: "vendor_record_payments", field: "row", schema: { on_delete: "SET NULL" } }));
    expect((await run(f.api, true)).changes).toEqual([]);
  });

  it("stops before any write when a policy already names a new collection", async () => {
    const f = fake([{ id: 1, policy: "p-admin", collection: "vendor_records", action: "read" }]);
    await expect(run(f.api, true)).rejects.toThrow("server-only");
    expect(f.writes).toEqual([]);
  });
});
