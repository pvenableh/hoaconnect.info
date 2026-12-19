/**
 * POST /api/hoa/units/update with the save-time check
 * (docs/plan-inbox-and-presence.md §3.2): no `expect` behaves as before, a
 * matching stamp saves, a stale one answers 409 with who and when and writes
 * nothing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const ops: any[] = [];
const stamped = { date_updated: "2026-12-18T10:00:00.000Z", user_updated: { first_name: "Dana", last_name: "Lee" } };

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: any, query: any) => ({ op: "readItem", collection, id, query }),
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
  updateItem: (collection: string, id: any, data: any) => ({ op: "updateItem", collection, id, data }),
}));

beforeEach(() => {
  ops.length = 0;
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("defineEventHandler", (f: any) => f);
  vi.stubGlobal("readBody", async (e: any) => e.body);
  vi.stubGlobal("requireAdminAccess", async () => {});
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      ops.push(op);
      if (op.op === "readItem" && op.query.fields.includes("date_updated")) return stamped;
      if (op.op === "readItem") return { id: "u1", organization: "org1" };
      if (op.op === "updateItem") return { id: "u1", ...op.data, date_updated: "2026-12-18T11:00:00.000Z" };
      return [];
    },
  }));
});

async function update(body: any) {
  vi.resetModules();
  const h = (await import("#core/server/api/hoa/units/update.post")).default as (e: any) => Promise<any>;
  return h({ body: { unitId: "u1", unit_number: "12", ...body } });
}
const writes = () => ops.filter((o) => o.op === "updateItem");

describe("home edit save check", () => {
  it("without expect nothing extra is read and the edit goes through", async () => {
    await update({});
    expect(ops.filter((o) => o.query?.fields?.includes("date_updated"))).toHaveLength(0);
    expect(writes()).toHaveLength(1);
  });

  it("a matching stamp saves and answers the new stamp", async () => {
    const res = await update({ expect: { date_updated: "2026-12-18T10:00:00Z" } });
    expect(writes()).toHaveLength(1);
    expect(res.unit.date_updated).toBe("2026-12-18T11:00:00.000Z");
  });

  it("a stale stamp answers 409 with who and when, and writes nothing", async () => {
    await expect(update({ expect: { date_updated: "2026-12-18T09:00:00Z" } })).rejects.toMatchObject({
      statusCode: 409,
      data: { code: "changed", by: "Dana Lee", at: "2026-12-18T10:00:00.000Z" },
    });
    expect(writes()).toHaveLength(0);
  });
});
