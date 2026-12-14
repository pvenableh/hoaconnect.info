/**
 * The PB.11 schema script against an in-memory Directus: a dry run only
 * reads, one apply makes the two collections, the field and the choice, a
 * second finds nothing, a field there as another type stops the run before any
 * write, and no policy is made (a policy on a new collection stops it).
 */
import { describe, it, expect } from "vitest";
import { runPastHelpersFields, SERVER_ONLY_COLLECTIONS, type PastHelpersApi } from "../../scripts/lib/past-helpers-fields";

const FROM = ["assistant", "same_payee", "dues_amount", "pairing", "split_rule"].map((v) => ({ value: v, text: v }));
const EXISTING = ["hoa_organizations", "hoa_members", "bank_transactions", "past_years", "bank_row_lines"];

function fake(over: { fields?: any[]; permissions?: any[] } = {}) {
  const db = {
    collections: EXISTING.map((collection) => ({ collection })),
    fields: [
      ...EXISTING.map((collection) => ({ collection, field: "id", type: "uuid" })),
      { collection: "bank_row_lines", field: "suggested_from", type: "string", meta: { interface: "select-dropdown", options: { choices: FROM } } },
      ...(over.fields ?? []),
    ] as any[],
    relations: [] as any[],
    permissions: (over.permissions ?? []) as any[],
  };
  const calls: string[] = [];
  const api: PastHelpersApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const [route] = path.split("?");
    const body = init.body as any;
    calls.push(`${method} ${route}`);
    if (method === "GET") {
      if (route === "/policies") return [{ id: "p-root", name: "Administrator", admin_access: true }, { id: "p-admin", name: "HOA Admin", admin_access: false }];
      return (db as any)[route!.slice(1)];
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
    return null;
  };
  const writes = () => calls.filter((c) => !c.startsWith("GET "));
  return { db, api, writes };
}

const run = (api: PastHelpersApi, apply: boolean, log: (l: string) => void = () => {}) => runPastHelpersFields({ api, apply, log });

describe("add-past-helpers", () => {
  it("makes GET requests only on a dry run, and names what it would do", async () => {
    const { api, writes } = fake();
    const { changes } = await run(api, false);
    expect(writes()).toEqual([]);
    expect(changes).toContain("create collection past_helpers (no policy)");
    expect(changes).toContain("create collection past_row_notes (no policy)");
    expect(changes).toContain("create past_helpers.organization (uuid, not null)");
    expect(changes).toContain("create past_row_notes.organization (uuid, not null)");
    expect(changes).toContain("create bank_row_lines.suggested_by (uuid)");
    expect(changes.at(-1)).toMatch(/^add choice helper .* to bank_row_lines\.suggested_from/);
  });

  it("applies once, then finds nothing to do", async () => {
    const { api, db, writes } = fake();
    await run(api, true);
    expect(db.collections.map((c) => c.collection)).toEqual(expect.arrayContaining([...SERVER_ONLY_COLLECTIONS]));
    expect(db.fields.find((f) => f.collection === "past_helpers" && f.field === "level")).toMatchObject({ schema: { default_value: "read_note" } });
    expect(db.relations.find((r) => r.collection === "past_row_notes" && r.field === "row")).toMatchObject({ related_collection: "bank_transactions", schema: { on_delete: "CASCADE" } });
    const choices = db.fields.find((f) => f.collection === "bank_row_lines" && f.field === "suggested_from").meta.options.choices.map((c: any) => c.value);
    expect(choices).toEqual(["assistant", "same_payee", "dues_amount", "pairing", "split_rule", "helper"]);
    const made = writes().length;

    const again = await run(api, true);
    expect(again.changes).toEqual([]);
    expect(writes()).toHaveLength(made);
  });

  it("stops before any write when a field is there as another type", async () => {
    const { api, writes } = fake({ fields: [{ collection: "bank_row_lines", field: "suggested_by", type: "string" }] });
    await expect(run(api, true)).rejects.toThrow(/suggested_by exists as "string", expected "uuid"/);
    expect(writes()).toEqual([]);
  });

  it("stops when PB.1's suggested_from is missing", async () => {
    const { api, db, writes } = fake();
    db.fields = db.fields.filter((f) => f.field !== "suggested_from");
    await expect(run(api, true)).rejects.toThrow(/suggested_from does not exist/);
    expect(writes()).toEqual([]);
  });

  it("makes no policy, and stops if a non-admin policy already names a new collection", async () => {
    const { api, writes } = fake();
    await run(api, true);
    expect(writes().some((w) => w.includes("/permissions") || w.includes("/policies"))).toBe(false);

    const held = fake({ permissions: [{ id: 9, policy: "p-admin", collection: "past_helpers", action: "read" }] });
    await expect(run(held.api, true)).rejects.toThrow(/past_helpers is server-only but HOA Admin has read on it \(permission #9\)/);
    expect(held.writes()).toEqual([]);
  });
});
