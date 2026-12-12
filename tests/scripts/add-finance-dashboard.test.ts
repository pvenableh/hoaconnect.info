/**
 * The FD.1 schema script against an in-memory Directus: a dry run only reads,
 * one apply makes everything, a second finds nothing to do, and the preflight
 * stops before any write.
 */
import { describe, it, expect } from "vitest";
import { runFinanceDashboardFields, type FinanceApi } from "../../scripts/lib/finance-dashboard-fields";

const OLD_CHOICES = ["maintenance", "utilities", "insurance", "landscaping", "admin", "other"].map((v) => ({ value: v, text: v }));

function fake(over: { fields?: any[]; permissions?: any[] } = {}) {
  const db = {
    collections: ["hoa_organizations", "payment_expenses", "hoa_vendors"].map((collection) => ({ collection })),
    fields: [
      { collection: "hoa_organizations", field: "name", type: "string" },
      { collection: "payment_expenses", field: "category", type: "string", meta: { options: { choices: OLD_CHOICES } } },
      ...(over.fields ?? []),
    ] as any[],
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
    const [, kind, a, b] = route!.split("/");
    if (kind === "collections") db.collections.push({ collection: body.collection });
    if (kind === "fields" && method === "POST") db.fields.push({ ...body, collection: a });
    if (kind === "fields" && method === "PATCH") db.fields.find((f) => f.collection === a && f.field === b).meta = body.meta;
    if (kind === "relations") db.relations.push(body);
    if (kind === "permissions") db.permissions.find((p) => String(p.id) === a).fields = body.fields;
    return null;
  };
  return { db, api, writes };
}

const run = (api: FinanceApi, apply: boolean) => runFinanceDashboardFields({ api, apply, log: () => {} });

describe("add-finance-dashboard", () => {
  it("writes nothing on a dry run", async () => {
    const { api, writes } = fake();
    const { changes } = await run(api, false);
    expect(writes).toEqual([]);
    expect(changes).toContain("create collection budgets");
    expect(changes).toContain("relate budget_lines.budget → budgets (on delete CASCADE)");
    expect(changes).toContain("relate payment_expenses.vendor_ref → hoa_vendors (on delete SET NULL)");
  });

  it("applies once, then has nothing left to do", async () => {
    const { api, db } = fake();
    const first = await run(api, true);
    const second = await run(api, true);
    expect(first.changes.length).toBeGreaterThan(0);
    expect(second.changes).toEqual([]);
    const category = db.fields.find((f) => f.collection === "payment_expenses" && f.field === "category");
    expect(category.meta.options.choices).toHaveLength(12);
    expect(db.permissions).toEqual([]);
  });

  it("takes the switches out of a rule that would write them", async () => {
    const { api, db } = fake({
      permissions: [{ id: 1, policy: "p-admin", collection: "hoa_organizations", action: "update", fields: ["*"] }],
    });
    await run(api, true);
    expect(db.permissions[0].fields).toEqual(["name"]);
  });

  it("stops before any write when a policy names a server-only collection", async () => {
    const { api, writes } = fake({ permissions: [{ id: 2, policy: "p-admin", collection: "budgets", action: "read", fields: ["*"] }] });
    await expect(run(api, true)).rejects.toThrow("server-only");
    expect(writes).toEqual([]);
  });

  it("stops before any write when a field has another type", async () => {
    const { api, writes } = fake({ fields: [{ collection: "payment_expenses", field: "paid_at_bank", type: "string" }] });
    await expect(run(api, true)).rejects.toThrow("expected \"boolean\"");
    expect(writes).toEqual([]);
  });
});
