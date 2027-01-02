/** The contract-to-project fields against an in-memory Directus. */
import { expect, it } from "vitest";
import { runContractToProjectFields } from "../../scripts/lib/contract-to-project-fields";
import type { TransactionFilesApi } from "../../scripts/lib/transaction-files-fields";

function fake() {
  const collections = ["hoa_projects", "hoa_project_events", "vendor_records"];
  const db: any = { collections: collections.map((collection) => ({ collection })), fields: collections.map((collection) => ({ collection, field: "id", type: "uuid" })), relations: [], policies: [] };
  const writes: string[] = [];
  const api: TransactionFilesApi = async (path, init = {}) => {
    const route = path.split("?")[0]!;
    if ((init.method ?? "GET") === "GET") {
      // An empty `_in` must never be asked: it could answer with every rule.
      if (route === "/permissions") throw new Error("asked for permissions");
      return db[route.slice(1)];
    }
    writes.push(`${init.method} ${route}`);
    if (route.startsWith("/fields/")) db.fields.push({ ...(init.body as any), collection: route.split("/")[2] });
    if (route === "/relations") db.relations.push(init.body);
    return null;
  };
  return { db, api, writes };
}

it("only reads on a dry run, adds five fields once, and touches nothing else", async () => {
  const f = fake();
  const dry = await runContractToProjectFields({ api: f.api, apply: false, log: () => {} });
  expect(f.writes).toEqual([]);
  expect(dry.changes).toHaveLength(7); // five fields, two of them relations
  await runContractToProjectFields({ api: f.api, apply: true, log: () => {} });
  expect(new Set(f.writes)).toEqual(new Set(["POST /fields/hoa_project_events", "POST /fields/hoa_projects", "POST /relations", "POST /utils/cache/clear"]));
  expect(f.db.relations.map((r: any) => [r.field, r.related_collection, r.schema.on_delete])).toEqual([
    ["record", "vendor_records", "SET NULL"],
    ["remind_to", "directus_users", "SET NULL"],
  ]);
  expect((await runContractToProjectFields({ api: f.api, apply: true, log: () => {} })).changes).toEqual([]);
});
