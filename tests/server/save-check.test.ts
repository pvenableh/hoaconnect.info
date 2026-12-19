/**
 * The save-time check (docs/plan-inbox-and-presence.md §3.2):
 *   POST /api/directus/items  update with `expect: { date_updated }`
 *   assertUnchanged           the shared helper
 *   useSaveGuard              the editor's side
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const calls: any[] = [];
const row = { date_updated: "2026-12-18T10:00:00.000Z", user_updated: { first_name: "Dana", last_name: "Lee" } };

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: any, query: any) => ({ op: "readItem", collection, id, query }),
  updateItem: (collection: string, id: any, data: any) => ({ op: "updateItem", collection, id, data }),
  readItems: () => ({}), createItem: () => ({}), deleteItem: () => ({}), deleteItems: () => ({}), aggregate: () => ({}),
}));

const app = { request: vi.fn(async (op: any) => { calls.push(op); return op.op === "readItem" ? row : { id: op.id, ...op.data, date_updated: "2026-12-18T11:00:00.000Z" }; }) };

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("getTypedDirectus", () => app);
  vi.stubGlobal("getUserSession", async () => ({ user: { id: "u1" } }));
  vi.stubGlobal("getUserDirectus", async () => app);
  vi.stubGlobal("getPublicDirectus", () => app);
  vi.stubGlobal("defineEventHandler", (f: any) => f);
  vi.stubGlobal("isRagConfigured", () => false);
  vi.stubGlobal("readBody", async (e: any) => e.body);
});

async function handler() {
  vi.resetModules();
  return (await import("#core/server/api/directus/items.post")).default as (e: any) => Promise<any>;
}
const update = (extra: any = {}) => ({ body: { collection: "hoa_requests", operation: "update", id: "r1", data: { title: "x" }, ...extra } });

describe("items proxy expect", () => {
  it("an update without expect behaves as before: no stamp read", async () => {
    const h = await handler();
    await h(update());
    expect(calls.map((c) => c.op)).toEqual(["updateItem"]);
  });

  it("a matching stamp saves", async () => {
    const h = await handler();
    await h(update({ expect: { date_updated: "2026-12-18T10:00:00Z" } }));
    expect(calls.map((c) => c.op)).toEqual(["readItem", "updateItem"]);
  });

  it("a stale stamp answers 409 with who and when, and writes nothing", async () => {
    const h = await handler();
    const err: any = await h(update({ expect: { date_updated: "2026-12-18T09:00:00Z" } })).catch((e) => e);
    expect(err.statusCode).toBe(409);
    expect(err.data).toEqual({ code: "changed", by: "Dana Lee", at: row.date_updated });
    expect(calls.some((c) => c.op === "updateItem")).toBe(false);
  });
});

describe("useSaveGuard", () => {
  it("Save mine anyway sends again without expect", async () => {
    const { useSaveGuard, useSaveConflict } = await import("#core/app/composables/useSaveGuard");
    const guard = useSaveGuard();
    guard.stamp.value = "2026-12-18T09:00:00Z";
    const sent: any[] = [];
    const stale = Object.assign(new Error("409"), { statusCode: 409, data: { data: { code: "changed", by: "Dana Lee", at: row.date_updated } } });
    const done = guard.save(async (exp) => {
      sent.push(exp);
      if (exp) throw stale;
      return { date_updated: "2026-12-18T12:00:00Z" };
    });
    await vi.waitFor(() => expect(useSaveConflict().pending.value).not.toBeNull());
    expect(useSaveConflict().pending.value).toMatchObject({ by: "Dana Lee" });
    useSaveConflict().choose("mine");
    await done;
    expect(sent).toEqual([{ date_updated: "2026-12-18T09:00:00Z" }, undefined]);
    expect(guard.stamp.value).toBe("2026-12-18T12:00:00Z");
  });
});
