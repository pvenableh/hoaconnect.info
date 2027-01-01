/** The contract alert fields against an in-memory Directus. */
import { expect, it } from "vitest";
import { runContractAlertFields } from "../../scripts/lib/contract-alerts-fields";
import type { TransactionFilesApi } from "../../scripts/lib/transaction-files-fields";

function fake() {
  const db: any = { collections: [{ collection: "vendor_records" }], fields: [{ collection: "vendor_records", field: "id", type: "uuid" }], relations: [], policies: [] };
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

it("only reads on a dry run, adds nine fields to contracts once, and touches nothing else", async () => {
  const f = fake();
  const dry = await runContractAlertFields({ api: f.api, apply: false, log: () => {} });
  expect(f.writes).toEqual([]);
  expect(dry.changes).toHaveLength(11); // nine fields, two of them people
  await runContractAlertFields({ api: f.api, apply: true, log: () => {} });
  expect(new Set(f.writes)).toEqual(new Set(["POST /fields/vendor_records", "POST /relations", "POST /utils/cache/clear"]));
  expect(f.db.relations.every((r: any) => r.related_collection === "directus_users" && r.schema.on_delete === "SET NULL")).toBe(true);
  expect((await runContractAlertFields({ api: f.api, apply: true, log: () => {} })).changes).toEqual([]);
});
