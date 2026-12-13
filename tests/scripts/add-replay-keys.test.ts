/**
 * scripts/lib/replay-keys.ts (package 4.12) against a fake Directus: a dry run
 * only reads and names every change, the apply makes them, a second run finds
 * nothing left, a policy that could write a key stops it before any write, and
 * a field that already holds a shared value is not made unique.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { runReplayKeys, seedEntry, type ReplayApi } from "../../scripts/lib/replay-keys";

const field = (collection: string, name: string, schema: Record<string, unknown> = { is_nullable: true }) => ({ collection, field: name, meta: {}, schema });

interface Store {
  collections: any[];
  fields: any[];
  relations: any[];
  permissions: any[];
  items: Record<string, any[]>;
}

function store(): Store {
  const names = ["money_approvals", "payment_transactions", "payment_allocations", "payment_schedules", "bank_transactions", "hoa_organizations", "hoa_members"];
  return {
    collections: names.map((collection) => ({ collection })),
    fields: names.map((c) => field(c, "id")),
    relations: [],
    permissions: [
      { id: 98, policy: "p-admin", collection: "hoa_organizations", action: "update", fields: ["id", "name"] },
      { id: 192, policy: "p-admin", collection: "payment_transactions", action: "update", fields: ["notes"] },
      { id: 211, policy: "p-member", collection: "payment_schedules", action: "read", fields: ["*"] },
    ],
    items: {
      hoa_organizations: [
        { id: "o-a", slug: "lenox", date_created: "2026-03-04T10:00:00Z", late_fee_enabled: true, late_fee_amount: 25, late_fee_kind: "flat", late_fee_repeat: "once", payment_grace_period_days: 15 },
        { id: "o-b", slug: "fresh", date_created: "2026-11-01T00:00:00Z" },
      ],
    },
  };
}

function fake(db: Store) {
  const writes: string[] = [];
  const api: ReplayApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const body = init.body as any;
    const url = new URL(path, "http://d");
    const [root, a, b] = url.pathname.slice(1).split("/");
    if (method !== "GET") writes.push(`${method} ${url.pathname}`);
    if (method === "GET") {
      if (root === "collections") return db.collections;
      if (root === "fields") return structuredClone(db.fields);
      if (root === "relations") return db.relations;
      if (root === "policies") return [{ id: "p-admin", name: "HOA Admin" }, { id: "p-member", name: "HOA Member" }];
      if (root === "permissions") return db.permissions;
      if (root === "items") {
        const groupBy = url.searchParams.get("groupBy[]");
        const rows = structuredClone(db.items[a!] ?? []);
        if (!groupBy) return rows;
        const counts = new Map<string, number>();
        for (const r of rows) if (r[groupBy] != null) counts.set(r[groupBy], (counts.get(r[groupBy]) ?? 0) + 1);
        return [...counts].map(([v, n]) => ({ [groupBy]: v, count: { "*": n } }));
      }
    }
    if (method === "POST" && root === "collections") return void db.collections.push({ collection: body.collection });
    if (method === "POST" && root === "fields") return void db.fields.push({ collection: a, field: body.field, meta: body.meta ?? {}, schema: body.schema ?? {} });
    if (method === "POST" && root === "relations") return void db.relations.push(body);
    if (method === "PATCH" && root === "fields") return void Object.assign(db.fields.find((x) => x.collection === a && x.field === b).schema, body.schema ?? {});
    if (method === "PATCH" && root === "items") return void Object.assign(db.items[a!]!.find((r) => r.id === b), body);
    throw new Error(`fake: ${method} ${path}`);
  };
  return { api, writes };
}

let db: Store;
let lines: string[];
beforeEach(() => {
  db = store();
  lines = [];
});
const run = (api: ReplayApi, apply: boolean) => runReplayKeys({ api, apply, log: (l) => lines.push(l) }, "2026-12-13");

const KEYS = ["money_approvals.client_key", "payment_transactions.dedupe_key", "payment_allocations.application_key", "payment_schedules.dedupe_key", "bank_transactions.payout_key"];

describe("add-replay-keys", () => {
  it("dry run: reads only, and names every key, the collection, the history and its seeds", async () => {
    const d = fake(db);
    const { changes } = await run(d.api, false);
    expect(d.writes).toEqual([]);
    for (const k of KEYS) expect(changes).toContain(`create ${k} (string, nullable, unique)`);
    expect(changes).toContain("create collection statement_sends (server token only)");
    expect(changes).toContain("create statement_sends.send_key (string, nullable, unique)");
    for (const f of ["organization", "member", "sent_by"]) expect(changes.some((c) => c.startsWith(`relate statement_sends.${f} →`)), f).toBe(true);
    expect(changes).toContain("create hoa_organizations.late_fee_history (json)");
    expect(changes).toContain("seed lenox's history from 2026-03-04 (on, flat 25, once, 15 days grace)");
    expect(changes.some((c) => c.startsWith("seed fresh's history from 2026-11-01 (off,"))).toBe(true);
  });

  it("apply: every key is unique, the send key is required, and each community is seeded once", async () => {
    await run(fake(db).api, true);
    for (const k of KEYS) {
      const [c, f] = k.split(".");
      expect(db.fields.find((x) => x.collection === c && x.field === f)?.schema).toMatchObject({ is_unique: true, is_nullable: true });
    }
    expect(db.fields.find((x) => x.collection === "statement_sends" && x.field === "send_key")?.schema).toMatchObject({ is_unique: true, is_nullable: false });
    expect(db.items.hoa_organizations![0]!.late_fee_history).toEqual([
      { from: "2026-03-04", enabled: true, kind: "flat", amount: 25, percent: null, repeat: "once", cap: null, graceDays: 15 },
    ]);
  });

  it("a second run finds nothing to change", async () => {
    await run(fake(db).api, true);
    const d = fake(db);
    const { changes } = await run(d.api, true);
    expect(changes).toEqual([]);
    expect(d.writes).toEqual([]);
  });

  it("a policy that could write a key stops the run before any write", async () => {
    db.permissions.push({ id: 300, policy: "p-admin", collection: "money_approvals", action: "create", fields: ["*"] });
    const d = fake(db);
    await expect(run(d.api, true)).rejects.toThrow(/#300 create money_approvals/);
    expect(d.writes).toEqual([]);
  });

  it("a policy on statement_sends stops the run", async () => {
    db.permissions.push({ id: 301, policy: "p-member", collection: "statement_sends", action: "read", fields: ["*"] });
    await expect(run(fake(db).api, true)).rejects.toThrow(/statement_sends, which is server-only/);
  });

  it("an existing field with a shared value is not made unique", async () => {
    db.fields.push(field("payment_schedules", "dedupe_key"));
    db.items.payment_schedules = [{ id: "s-1", dedupe_key: "g:f" }, { id: "s-2", dedupe_key: "g:f" }];
    await expect(run(fake(db).api, true)).rejects.toThrow(/payment_schedules.dedupe_key has 1 value/);
  });

  it("the seed takes the settings as the app reads them", () => {
    expect(seedEntry({ late_fee_kind: "greater_of", late_fee_amount: 25, late_fee_percent: 5, late_fee_cap: 0 }, "2026-12-13")).toMatchObject({
      from: "2026-12-13",
      kind: "greater_of",
      percent: 5,
      cap: null,
    });
  });
});
