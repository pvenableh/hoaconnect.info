/**
 * The 7.0 schema script against an in-memory Directus: a dry run only reads,
 * one apply makes everything, a second finds nothing, a stopped apply is
 * finished by a second run, a field there as another type stops the run
 * before any write, no policy is made for `payment_plans`, the plan rules are
 * shut to every non-admin write rule, and the `plan` choices are added once.
 */
import { describe, it, expect } from "vitest";
import { CHOICES, runPaymentPlanFields, SERVER_ONLY_COLLECTIONS, SHUT_FIELDS, type PaymentPlanApi } from "../../scripts/lib/payment-plan-fields";
import { ADMIN_SHUT_FIELDS } from "#core/shared/roles/admin-shut-fields";
import { entryFor } from "#core/shared/export/collections";

const EXISTING = ["hoa_organizations", "hoa_members", "hoa_units", "money_approvals", "payment_requests"];

const dropdown = (collection: string, field: string, values: string[]) => ({
  collection,
  field,
  type: "string",
  meta: { interface: "select-dropdown", options: { choices: values.map((value) => ({ value, text: value })) } },
});
const KIND = () => dropdown("money_approvals", "kind", ["spend", "void", "waive", "move", "transfer", "credit", "refund", "opening"]);
const SOURCE = (withPlan = true) => dropdown("payment_requests", "source", ["schedule", "manual", "late_fee", ...(withPlan ? ["plan"] : []), "quickbooks"]);

function fake(over: { fields?: any[]; permissions?: any[]; failOn?: string; source?: any } = {}) {
  const db = {
    collections: EXISTING.map((collection) => ({ collection })),
    fields: [...EXISTING.map((collection) => ({ collection, field: "id", type: "uuid" })), KIND(), over.source ?? SOURCE(), ...(over.fields ?? [])] as any[],
    relations: [] as any[],
    permissions: (over.permissions ?? []) as any[],
  };
  const calls: string[] = [];
  let failOn = over.failOn;
  const api: PaymentPlanApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const [route] = path.split("?");
    const body = init.body as any;
    calls.push(`${method} ${route}`);
    if (method === "GET") {
      if (route === "/policies") return [{ id: "p-root", name: "Administrator", admin_access: true }, { id: "p-admin", name: "HOA Admin", admin_access: false }];
      return structuredClone((db as any)[route!.slice(1)]);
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
    if (kind === "fields" && method === "POST") db.fields.push({ ...body, collection: a });
    if (kind === "fields" && method === "PATCH") {
      const field = db.fields.find((f) => f.collection === a && f.field === b);
      field.meta = { ...field.meta, ...body.meta };
    }
    if (kind === "relations") db.relations.push(body);
    if (kind === "permissions") Object.assign(db.permissions.find((p) => String(p.id) === a), body);
    return null;
  };
  const writes = () => calls.filter((c) => !c.startsWith("GET "));
  const choicesOf = (collection: string, field: string): string[] =>
    db.fields.find((f) => f.collection === collection && f.field === field).meta.options.choices.map((c: any) => c.value);
  return { db, api, writes, choicesOf };
}

const run = (api: PaymentPlanApi, apply: boolean) => runPaymentPlanFields({ api, apply, log: () => {} });

describe("add-payment-plan-fields", () => {
  it("makes GET requests only on a dry run, and names what it would do", async () => {
    const { api, writes } = fake({ permissions: [{ id: 3, policy: "p-admin", collection: "hoa_organizations", action: "update", fields: ["*"] }] });
    const { changes } = await run(api, false);
    expect(writes()).toEqual([]);
    expect(changes).toContain("create collection payment_plans (no policy)");
    expect(changes).toContain("create payment_plans.organization (uuid, not null)");
    expect(changes).toContain("relate payment_plans.organization → hoa_organizations (on delete CASCADE)");
    expect(changes).toContain("relate payment_plans.member → hoa_members (on delete SET NULL)");
    expect(changes).toContain("relate payment_plans.unit → hoa_units (on delete SET NULL)");
    expect(changes).toContain("relate payment_plans.approval → money_approvals (on delete SET NULL)");
    expect(changes).toContain("relate payment_plans.requested_by → directus_users (on delete SET NULL)");
    expect(changes).toContain("create payment_plans.status (string, choices asked/active/paid_off/ended/rejected/withdrawn, not null, default asked)");
    expect(changes).toContain("create payment_plans.open_key (string, max 255, unique)");
    expect(changes).toContain("create payment_plans.total_cents (integer)");
    expect(changes).toContain("create payment_plans.autopay (boolean, not null, default false)");
    expect(changes).toContain("create payment_plans.end_reason (string, choices board/sold)");
    expect(changes).toContain("create payment_plans.late_since (date)");
    expect(changes).toContain("create money_approvals.payment_plan (uuid)");
    expect(changes).toContain("relate money_approvals.payment_plan → payment_plans (on delete SET NULL)");
    expect(changes).toContain("create hoa_organizations.payment_plan_rules (json)");
    expect(changes).toContain("add plan to money_approvals.kind");
    // payment_requests.source already has `plan`.
    expect(changes.some((c) => c.includes("payment_requests.source"))).toBe(false);
    expect(changes.some((c) => c.startsWith("set HOA Admin update on hoa_organizations (#3)"))).toBe(true);
  });

  it("applies once, then finds nothing to do", async () => {
    const { api, db, writes, choicesOf } = fake({ source: SOURCE(false) });
    await run(api, true);
    expect(db.collections.map((c) => c.collection)).toContain("payment_plans");
    expect(db.relations.find((r) => r.collection === "money_approvals")).toMatchObject({ related_collection: "payment_plans", schema: { on_delete: "SET NULL" } });
    // Choices already there are kept, in order, and `plan` is added at the end.
    expect(choicesOf("money_approvals", "kind")).toEqual(["spend", "void", "waive", "move", "transfer", "credit", "refund", "opening", "plan"]);
    expect(choicesOf("payment_requests", "source")).toEqual(["schedule", "manual", "late_fee", "quickbooks", "plan"]);
    const made = writes().length;

    const again = await run(api, true);
    expect(again.changes).toEqual([]);
    expect(writes()).toHaveLength(made);
  });

  it("finishes a run stopped by a 503 when run again", async () => {
    for (const failOn of ["POST /relations", "PATCH /fields/money_approvals/kind"]) {
      const { api, db, choicesOf } = fake({ failOn });
      await expect(run(api, true)).rejects.toThrow(/503/);
      await run(api, true);
      expect(db.fields.filter((f) => f.collection === "payment_plans" && f.field === "organization")).toHaveLength(1);
      expect(db.relations.filter((r) => r.collection === "payment_plans" && r.field === "organization")).toHaveLength(1);
      expect(choicesOf("money_approvals", "kind").filter((v) => v === "plan")).toHaveLength(1);
      expect((await run(api, true)).changes).toEqual([]);
    }
  });

  it("stops before any write when a field is there as another type", async () => {
    const { api, writes } = fake({ fields: [{ collection: "money_approvals", field: "payment_plan", type: "integer" }] });
    await expect(run(api, true)).rejects.toThrow(/money_approvals\.payment_plan exists as "integer", expected "uuid"/);
    expect(writes()).toEqual([]);
  });

  it("stops before any write when a dropdown it adds to is missing", async () => {
    const { api, db, writes } = fake();
    db.fields = db.fields.filter((f) => !(f.collection === "money_approvals" && f.field === "kind"));
    await expect(run(api, true)).rejects.toThrow(/money_approvals\.kind does not exist/);
    expect(writes()).toEqual([]);
  });

  it("makes no policy, and stops if a non-admin policy already names payment_plans", async () => {
    const { api, writes } = fake();
    await run(api, true);
    expect(writes().some((w) => w.includes("/permissions") || w.includes("/policies"))).toBe(false);

    for (const collection of SERVER_ONLY_COLLECTIONS) {
      const held = fake({ permissions: [{ id: 9, policy: "p-admin", collection, action: "read" }] });
      await expect(run(held.api, true)).rejects.toThrow(new RegExp(`${collection} is server-only but HOA Admin has read on it \\(permission #9\\)`));
      expect(held.writes()).toEqual([]);
    }
  });

  it("takes the plan rules out of every non-admin write rule", async () => {
    const { api, db } = fake({
      fields: [
        { collection: "hoa_organizations", field: "name", type: "string" },
        { collection: "hoa_organizations", field: "books_start_date", type: "date" },
      ],
      permissions: [
        { id: 1, policy: "p-admin", collection: "hoa_organizations", action: "update", fields: ["*"] },
        { id: 2, policy: "p-admin", collection: "hoa_organizations", action: "create", fields: ["name", "payment_plan_rules"] },
        { id: 3, policy: "p-root", collection: "hoa_organizations", action: "update", fields: ["*"] },
        { id: 4, policy: "p-admin", collection: "hoa_organizations", action: "read", fields: ["*"] },
      ],
    });
    await run(api, true);
    const fieldsOf = (id: number) => db.permissions.find((p) => p.id === id).fields;
    // "*" is spelled out without the new field, and without what was already shut.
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

  it("adds only the plan choices", () => {
    expect(CHOICES.flatMap((c) => c.choices.map(([v]) => `${c.collection}.${c.field}=${v}`))).toEqual(["money_approvals.kind=plan", "payment_requests.source=plan"]);
  });

  it("exports payment plans in both copies, as the charges are", () => {
    expect(entryFor("payment_plans")?.tiers).toEqual(entryFor("payment_requests")?.tiers);
  });
});
