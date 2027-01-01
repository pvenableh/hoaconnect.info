/** The project payments schema script against an in-memory Directus. */
import { describe, it, expect } from "vitest";
import { runProjectPaymentsFields } from "../../scripts/lib/project-payments-fields";
import type { TransactionFilesApi } from "../../scripts/lib/transaction-files-fields";

const EXISTING = ["hoa_organizations", "bank_transactions", "hoa_projects", "hoa_project_events", "hoa_meetings"];

function fake(over: { fields?: any[]; permissions?: any[]; without?: string } = {}) {
  const db = {
    collections: EXISTING.filter((c) => c !== over.without).map((collection) => ({ collection })),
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

const run = (api: TransactionFilesApi, apply: boolean, log: (l: string) => void = () => {}) => runProjectPaymentsFields({ api, apply, log });

describe("add-project-payments", () => {
  it("only reads on a dry run, and names both changes", async () => {
    const { api, writes } = fake();
    const { changes } = await run(api, false);
    expect(writes()).toEqual([]);
    expect(changes).toContain("create collection project_payments (no policy)");
    expect(changes).toContain("create project_payments.amount (decimal, not null)");
    expect(changes).toContain("create hoa_project_events.meeting (uuid)");
    expect(changes.join()).not.toContain("transaction_files");
  });

  it("applies once; a removed statement or step leaves the payment, a deleted project takes it", async () => {
    const { api, db, writes } = fake();
    await run(api, true);
    const onDelete = (c: string, f: string) => db.relations.find((r) => r.collection === c && r.field === f)?.schema.on_delete;
    expect([onDelete("project_payments", "row"), onDelete("project_payments", "step"), onDelete("project_payments", "project")]).toEqual(["SET NULL", "SET NULL", "CASCADE"]);
    expect(onDelete("hoa_project_events", "meeting")).toBe("SET NULL");
    expect(writes().some((w) => /permissions|policies/.test(w))).toBe(false);
    expect((await run(api, true)).changes).toEqual([]);
  });

  it("stops before any write on a conflict, a missing collection, or a policy already there", async () => {
    for (const [over, says] of [
      [{ fields: [{ collection: "project_payments", field: "amount", type: "string" }] }, /amount exists as "string"/],
      [{ without: "hoa_project_events" }, /hoa_project_events does not exist/],
      [{ permissions: [{ id: 9, policy: "p-admin", collection: "project_payments", action: "read" }] }, /project_payments is server-only/],
    ] as const) {
      const f = fake(over as any);
      await expect(run(f.api, true)).rejects.toThrow(says);
      expect(f.writes()).toEqual([]);
    }
  });
});
