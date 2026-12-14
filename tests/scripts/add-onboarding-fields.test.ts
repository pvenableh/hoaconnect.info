/**
 * The 5.1a schema script against an in-memory Directus: a dry run only reads,
 * one apply makes everything, a second finds nothing, a stopped apply is
 * finished by a second run, a field there as another type stops the run before
 * any write, no policy is made, and no write rule keeps the route-only fields.
 */
import { describe, it, expect } from "vitest";
import { runOnboardingFields, SERVER_ONLY_COLLECTIONS, type OnboardingApi } from "../../scripts/lib/onboarding-fields";
import { entryFor } from "#core/shared/export/collections";

const EXISTING = ["hoa_organizations", "hoa_units", "hoa_members", "hoa_emails", "hoa_email_recipients"];
const REASONS = ["bounced", "opted_out"].map((v) => ({ value: v, text: v }));

function fake(over: { fields?: any[]; permissions?: any[]; failOn?: string } = {}) {
  const db = {
    collections: EXISTING.map((collection) => ({ collection })),
    fields: [
      ...EXISTING.map((collection) => ({ collection, field: "id", type: "uuid" })),
      { collection: "hoa_units", field: "unit_number", type: "string" },
      { collection: "hoa_email_recipients", field: "suppressed_reason", type: "string", meta: { interface: "select-dropdown", options: { choices: REASONS } } },
      ...(over.fields ?? []),
    ] as any[],
    relations: [] as any[],
    permissions: (over.permissions ?? []) as any[],
  };
  const calls: string[] = [];
  let failOn = over.failOn;
  const api: OnboardingApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const [route] = path.split("?");
    const body = init.body as any;
    calls.push(`${method} ${route}`);
    if (method === "GET") {
      if (route === "/policies") return [{ id: "p-root", name: "Administrator", admin_access: true }, { id: "p-admin", name: "HOA Admin", admin_access: false }];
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
    if (kind === "fields" && method === "POST") db.fields.push({ ...body, collection: a });
    if (kind === "fields" && method === "PATCH") {
      const f = db.fields.find((x) => x.collection === a && x.field === b);
      f.meta = { ...f.meta, ...body.meta };
    }
    if (kind === "relations") db.relations.push(body);
    if (kind === "permissions") Object.assign(db.permissions.find((p) => String(p.id) === a), body);
    return null;
  };
  const writes = () => calls.filter((c) => !c.startsWith("GET "));
  return { db, api, writes };
}

const run = (api: OnboardingApi, apply: boolean) => runOnboardingFields({ api, apply, log: () => {} });

describe("add-onboarding-fields", () => {
  it("makes GET requests only on a dry run, and names what it would do", async () => {
    const { api, writes } = fake({ permissions: [{ id: 3, policy: "p-admin", collection: "hoa_units", action: "update", fields: ["*"] }] });
    const { changes } = await run(api, false);
    expect(writes()).toEqual([]);
    for (const collection of SERVER_ONLY_COLLECTIONS) expect(changes).toContain(`create collection ${collection} (no policy)`);
    expect(changes).toContain("create hoa_units.address (json)");
    expect(changes).toContain("create hoa_units.account_number (string, max 60)");
    expect(changes).toContain("create hoa_members.import_ref (string, max 80)");
    expect(changes).toContain("create hoa_organizations.payments_launch (json)");
    expect(changes).toContain("create setup_imports.organization (uuid, not null)");
    expect(changes).toContain("create setup_imports.client_key (string, max 255, unique)");
    expect(changes).toContain("relate launch_kits.email → hoa_emails (on delete SET NULL)");
    expect(changes.some((c) => c.startsWith("set HOA Admin update on hoa_units (#3)"))).toBe(true);
    expect(changes.at(-1)).toMatch(/^add choice private .* to hoa_email_recipients\.suppressed_reason/);
    // hoa_emails has no `kind`: nothing is made for it.
    expect(changes.some((c) => c.includes("hoa_emails.kind"))).toBe(false);
  });

  it("applies once, then finds nothing to do", async () => {
    const { api, db, writes } = fake();
    await run(api, true);
    expect(db.collections.map((c) => c.collection)).toEqual(expect.arrayContaining([...SERVER_ONLY_COLLECTIONS]));
    expect(db.relations.find((r) => r.collection === "launch_kits" && r.field === "organization")).toMatchObject({ related_collection: "hoa_organizations", schema: { on_delete: "CASCADE" } });
    const reasons = db.fields.find((f) => f.field === "suppressed_reason").meta.options.choices.map((c: any) => c.value);
    expect(reasons).toEqual(["bounced", "opted_out", "private"]);
    const made = writes().length;

    const again = await run(api, true);
    expect(again.changes).toEqual([]);
    expect(writes()).toHaveLength(made);
  });

  it("finishes a run stopped by a 503 when run again", async () => {
    const { api, db } = fake({ failOn: "POST /relations" });
    await expect(run(api, true)).rejects.toThrow(/503/);
    await run(api, true);
    expect(db.fields.filter((f) => f.collection === "setup_imports" && f.field === "organization")).toHaveLength(1);
    expect(db.relations.filter((r) => r.collection === "setup_imports" && r.field === "organization")).toHaveLength(1);
    expect((await run(api, true)).changes).toEqual([]);
  });

  it("adds launch_kit only where hoa_emails.kind is a closed choice list", async () => {
    const { api, db } = fake({ fields: [{ collection: "hoa_emails", field: "kind", type: "string", meta: { options: { choices: [{ value: "send", text: "Send" }] } } }] });
    await run(api, true);
    expect(db.fields.find((f) => f.collection === "hoa_emails" && f.field === "kind").meta.options.choices.map((c: any) => c.value)).toEqual(["send", "launch_kit"]);

    const open = fake({ fields: [{ collection: "hoa_emails", field: "kind", type: "string", meta: {} }] });
    expect((await run(open.api, false)).changes.some((c) => c.includes("hoa_emails.kind"))).toBe(false);
  });

  it("stops before any write when a field is there as another type", async () => {
    const { api, writes } = fake({ fields: [{ collection: "hoa_units", field: "address", type: "string" }] });
    await expect(run(api, true)).rejects.toThrow(/hoa_units\.address exists as "string", expected "json"/);
    expect(writes()).toEqual([]);
  });

  it("makes no policy, and stops if a non-admin policy already names a new collection", async () => {
    const { api, writes } = fake();
    await run(api, true);
    expect(writes().some((w) => w.includes("/permissions") || w.includes("/policies"))).toBe(false);

    const held = fake({ permissions: [{ id: 9, policy: "p-admin", collection: "launch_kits", action: "read" }] });
    await expect(run(held.api, true)).rejects.toThrow(/launch_kits is server-only but HOA Admin has read on it \(permission #9\)/);
    expect(held.writes()).toEqual([]);
  });

  it("takes the route-only fields out of every non-admin write rule", async () => {
    const { api, db } = fake({
      fields: [{ collection: "hoa_units", field: "dues_rate", type: "decimal" }],
      permissions: [
        { id: 1, policy: "p-admin", collection: "hoa_units", action: "update", fields: ["*"] },
        { id: 2, policy: "p-admin", collection: "hoa_units", action: "create", fields: ["unit_number", "address"] },
        { id: 3, policy: "p-root", collection: "hoa_units", action: "update", fields: ["*"] },
        { id: 4, policy: "p-admin", collection: "hoa_units", action: "read", fields: ["*"] },
      ],
    });
    await run(api, true);
    const fieldsOf = (id: number) => db.permissions.find((p) => p.id === id).fields;
    // "*" is spelled out without the new fields, and without what was already shut.
    expect(fieldsOf(1)).toEqual(["id", "unit_number"]);
    expect(fieldsOf(2)).toEqual(["unit_number"]);
    expect(fieldsOf(3)).toEqual(["*"]);
    expect(fieldsOf(4)).toEqual(["*"]);
  });

  it("keeps the new collections in the community's own export copy only", () => {
    for (const collection of SERVER_ONLY_COLLECTIONS) expect(entryFor(collection)?.tiers).toEqual(["full"]);
  });
});
