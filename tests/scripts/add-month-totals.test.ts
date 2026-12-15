/**
 * The FD.6 schema script against an in-memory Directus: a dry run only reads,
 * one apply makes everything, a second finds nothing to do, and the preflight
 * stops before any write.
 */
import { describe, it, expect } from "vitest";
import type { FinanceApi } from "../../scripts/lib/finance-dashboard-fields";
import { runMonthTotalsFields } from "../../scripts/lib/month-totals-fields";

function fake(over: { fields?: any[]; permissions?: any[] } = {}) {
  const db = {
    collections: ["hoa_organizations", "hoa_financial_reports"].map((collection) => ({ collection })),
    fields: [{ collection: "hoa_organizations", field: "name", type: "string" }, ...(over.fields ?? [])] as any[],
    relations: [] as any[],
    permissions: (over.permissions ?? []) as any[],
  };
  const writes: string[] = [];
  const api: FinanceApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const [route] = path.split("?");
    const body = init.body as any;
    if (method === "GET") {
      if (route === "/policies") return [{ id: "p-admin", name: "HOA Admin", admin_access: false }];
      return (db as any)[route!.slice(1)];
    }
    writes.push(`${method} ${route}`);
    const [, kind, a] = route!.split("/");
    if (kind === "collections") db.collections.push({ collection: body.collection });
    if (kind === "fields") db.fields.push({ ...body, collection: a });
    if (kind === "relations") db.relations.push(body);
    if (kind === "permissions") db.permissions.find((p) => String(p.id) === a).fields = body.fields;
    return null;
  };
  return { db, api, writes };
}

const run = (api: FinanceApi, apply: boolean) => runMonthTotalsFields({ api, apply, log: () => {} });

describe("add-month-totals", () => {
  it("writes nothing on a dry run, and names every change", async () => {
    const { api, writes } = fake();
    const { changes } = await run(api, false);
    expect(writes).toEqual([]);
    expect(changes).toContain("create collection month_totals");
    expect(changes).toContain("create month_totals.scope_key (string, unique, required)");
    expect(changes).toContain("relate month_totals.statement → hoa_financial_reports (on delete SET NULL)");
    expect(changes).toContain("create hoa_organizations.month_totals_on (boolean, default false, required)");
  });

  it("applies once with no permission row, then has nothing left to do", async () => {
    const { api, db } = fake();
    const first = await run(api, true);
    const second = await run(api, true);
    expect(first.changes.length).toBeGreaterThan(0);
    expect(second.changes).toEqual([]);
    expect(db.permissions).toEqual([]);
  });

  it("takes the flag out of a rule that would write it", async () => {
    const { api, db } = fake({ permissions: [{ id: 1, policy: "p-admin", collection: "hoa_organizations", action: "update", fields: ["*"] }] });
    await run(api, true);
    expect(db.permissions[0].fields).toEqual(["name"]);
  });

  it("stops before any write when a policy names the collection", async () => {
    const { api, writes } = fake({ permissions: [{ id: 2, policy: "p-admin", collection: "month_totals", action: "read", fields: ["*"] }] });
    await expect(run(api, true)).rejects.toThrow("server-only");
    expect(writes).toEqual([]);
  });

  it("stops before any write when a field has another type", async () => {
    const { api, writes } = fake({ fields: [{ collection: "month_totals", field: "lines", type: "text" }] });
    await expect(run(api, true)).rejects.toThrow('expected "json"');
    expect(writes).toEqual([]);
  });
});
