/**
 * The 6.1a schema script against an in-memory Directus: a dry run only reads
 * and names the two communities whose law it would set, one apply makes
 * everything, a second finds nothing, a stopped apply is finished by a second
 * run, a field there as another type stops the run before any write, no policy
 * is made, and no write rule keeps the server-only fields.
 */
import { describe, it, expect } from "vitest";
import { runFundRoutingFields, SERVER_ONLY_COLLECTIONS, SHUT_FIELDS, type FundRoutingApi } from "../../scripts/lib/fund-routing-fields";
import { ADMIN_SHUT_FIELDS } from "#core/shared/roles/admin-shut-fields";
import { entryFor } from "#core/shared/export/collections";

const EXISTING = ["hoa_organizations", "finance_funds", "stripe_payouts", "payment_transactions", "bank_accounts"];

function fake(over: { fields?: any[]; permissions?: any[]; orgs?: any[]; failOn?: string } = {}) {
  const db = {
    collections: EXISTING.map((collection) => ({ collection })),
    fields: [...EXISTING.map((collection) => ({ collection, field: "id", type: "uuid" })), ...(over.fields ?? [])] as any[],
    relations: [] as any[],
    permissions: (over.permissions ?? []) as any[],
    orgs: (over.orgs ?? [
      { id: "o-1033", name: "1033 Lenox", slug: "1033-lenox" },
      { id: "o-test", name: "Payments Test HOA", slug: "payments-test" },
    ]) as any[],
  };
  const calls: string[] = [];
  const reads: string[] = [];
  let failOn = over.failOn;
  const api: FundRoutingApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const [route] = path.split("?");
    const body = init.body as any;
    calls.push(`${method} ${route}`);
    if (method === "GET") {
      reads.push(path);
      if (route === "/policies") return [{ id: "p-root", name: "Administrator", admin_access: true }, { id: "p-admin", name: "HOA Admin", admin_access: false }];
      if (route === "/items/hoa_organizations") return db.orgs.map((o) => ({ ...o }));
      return (db as any)[route!.slice(1)];
    }
    if (failOn && `${method} ${route}` === failOn) {
      failOn = undefined;
      throw new Error("HTTP 503 Under pressure");
    }
    const [, kind, a, b] = route!.split("/");
    if (kind === "collections") {
      db.collections.push({ collection: body.collection });
      db.fields.push({ collection: body.collection, field: "id", type: "uuid" });
    }
    if (kind === "fields") db.fields.push({ ...body, collection: a });
    if (kind === "relations") db.relations.push(body);
    if (kind === "permissions") Object.assign(db.permissions.find((p) => String(p.id) === a), body);
    if (kind === "items") Object.assign(db.orgs.find((o) => o.id === b), body);
    return null;
  };
  const writes = () => calls.filter((c) => !c.startsWith("GET "));
  return { db, api, writes, reads };
}

const run = (api: FundRoutingApi, apply: boolean) => runFundRoutingFields({ api, apply, log: () => {} });

describe("add-fund-routing-fields", () => {
  it("makes GET requests only on a dry run, and names what it would do", async () => {
    const { api, writes, reads } = fake({ permissions: [{ id: 3, policy: "p-admin", collection: "finance_funds", action: "update", fields: ["*"] }] });
    const { changes } = await run(api, false);
    expect(writes()).toEqual([]);
    for (const collection of SERVER_ONLY_COLLECTIONS) {
      expect(changes).toContain(`create collection ${collection} (no policy)`);
      expect(changes).toContain(`create ${collection}.organization (uuid, not null)`);
      expect(changes).toContain(`relate ${collection}.organization → hoa_organizations (on delete CASCADE)`);
    }
    expect(changes).toContain("create hoa_organizations.governing_law (string, choices fl_718/fl_719/fl_720/other)");
    expect(changes).toContain("create hoa_organizations.governing_law_detail (json)");
    expect(changes).toContain("create hoa_organizations.fund_routing (string, choices sweep/routed, not null, default sweep)");
    expect(changes).toContain("create hoa_organizations.fund_routing_from (timestamp)");
    expect(changes).toContain("relate finance_funds.payout_account → payout_accounts (on delete SET NULL)");
    expect(changes).toContain("relate stripe_payouts.payout_account → payout_accounts (on delete SET NULL)");
    expect(changes).toContain("create stripe_payouts.route_key (string, max 255, unique)");
    expect(changes).toContain("create stripe_payouts.route_lines (json)");
    expect(changes).toContain("create payment_transactions.available_on (date)");
    expect(changes).toContain("create route_runs.run_key (string, max 255, unique)");
    expect(changes.some((c) => c.startsWith("set HOA Admin update on finance_funds (#3)"))).toBe(true);
    expect(changes.slice(-2)).toEqual([
      "set governing_law = fl_718 on 1033 Lenox (1033-lenox)",
      "set governing_law = fl_718 on Payments Test HOA (payments-test)",
    ]);
    // The field does not exist yet, so it is not asked for.
    expect(reads.find((r) => r.startsWith("/items/"))).not.toContain("governing_law");
  });

  it("applies once, then finds nothing to do", async () => {
    const { api, db, writes } = fake();
    await run(api, true);
    expect(db.collections.map((c) => c.collection)).toEqual(expect.arrayContaining([...SERVER_ONLY_COLLECTIONS]));
    expect(db.relations.find((r) => r.collection === "finance_funds")).toMatchObject({ related_collection: "payout_accounts", schema: { on_delete: "SET NULL" } });
    expect(db.orgs.map((o) => o.governing_law)).toEqual(["fl_718", "fl_718"]);
    const made = writes().length;

    const again = await run(api, true);
    expect(again.changes).toEqual([]);
    expect(writes()).toHaveLength(made);
  });

  it("finishes a run stopped by a 503 when run again", async () => {
    for (const failOn of ["POST /relations", "PATCH /items/hoa_organizations/o-test"]) {
      const { api, db } = fake({ failOn });
      await expect(run(api, true)).rejects.toThrow(/503/);
      await run(api, true);
      expect(db.fields.filter((f) => f.collection === "payout_accounts" && f.field === "organization")).toHaveLength(1);
      expect(db.relations.filter((r) => r.collection === "payout_accounts" && r.field === "organization")).toHaveLength(1);
      expect(db.orgs.map((o) => o.governing_law)).toEqual(["fl_718", "fl_718"]);
      expect((await run(api, true)).changes).toEqual([]);
    }
  });

  it("never changes a law already set, and skips a community that is not there", async () => {
    const { api, db, writes } = fake({
      fields: [{ collection: "hoa_organizations", field: "governing_law", type: "string" }],
      orgs: [{ id: "o-1033", name: "1033 Lenox", slug: "1033-lenox", governing_law: "other" }],
    });
    const { changes } = await run(api, true);
    expect(changes.some((c) => c.startsWith("set governing_law"))).toBe(false);
    expect(writes().some((w) => w.includes("/items/"))).toBe(false);
    expect(db.orgs[0].governing_law).toBe("other");
  });

  it("stops before any write when a field is there as another type", async () => {
    const { api, writes } = fake({ fields: [{ collection: "payment_transactions", field: "available_on", type: "timestamp" }] });
    await expect(run(api, true)).rejects.toThrow(/payment_transactions\.available_on exists as "timestamp", expected "date"/);
    expect(writes()).toEqual([]);
  });

  it("makes no policy, and stops if a non-admin policy already names a new collection", async () => {
    const { api, writes } = fake();
    await run(api, true);
    expect(writes().some((w) => w.includes("/permissions") || w.includes("/policies"))).toBe(false);

    for (const collection of SERVER_ONLY_COLLECTIONS) {
      const held = fake({ permissions: [{ id: 9, policy: "p-admin", collection, action: "read" }] });
      await expect(run(held.api, true)).rejects.toThrow(new RegExp(`${collection} is server-only but HOA Admin has read on it \\(permission #9\\)`));
      expect(held.writes()).toEqual([]);
    }
  });

  it("takes the server-only fields out of every non-admin write rule", async () => {
    const { api, db } = fake({
      fields: [
        { collection: "hoa_organizations", field: "name", type: "string" },
        { collection: "hoa_organizations", field: "books_start_date", type: "date" },
      ],
      permissions: [
        { id: 1, policy: "p-admin", collection: "hoa_organizations", action: "update", fields: ["*"] },
        { id: 2, policy: "p-admin", collection: "finance_funds", action: "create", fields: ["name", "payout_account"] },
        { id: 3, policy: "p-root", collection: "hoa_organizations", action: "update", fields: ["*"] },
        { id: 4, policy: "p-admin", collection: "hoa_organizations", action: "read", fields: ["*"] },
      ],
    });
    await run(api, true);
    const fieldsOf = (id: number) => db.permissions.find((p) => p.id === id).fields;
    // "*" is spelled out without the new fields, and without what was already shut.
    expect(fieldsOf(1)).toEqual(["id", "name"]);
    expect(fieldsOf(2)).toEqual(["name"]);
    expect(fieldsOf(3)).toEqual(["*"]);
    expect(fieldsOf(4)).toEqual(["*"]);
  });

  it("names the same shut fields as the list setup-directus-permissions reads", () => {
    for (const [collection, shut] of Object.entries(SHUT_FIELDS)) {
      for (const action of ["create", "update"] as const) expect(ADMIN_SHUT_FIELDS[collection]?.[action]?.shut).toEqual(expect.arrayContaining([...shut]));
    }
  });

  it("keeps the new collections in the community's own export copy only", () => {
    for (const collection of SERVER_ONLY_COLLECTIONS) expect(entryFor(collection)?.tiers).toEqual(["full"]);
  });
});
