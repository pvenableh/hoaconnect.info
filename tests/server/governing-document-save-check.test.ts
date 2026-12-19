/**
 * PATCH /api/governing/documents/:id with the save-time check
 * (docs/plan-inbox-and-presence.md §3.2): no `expect` behaves as before, a
 * matching stamp saves, a stale one answers 409 with who and when and writes
 * nothing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const edit = vi.fn(async () => ({ id: "d1", changed: true }));
const reads: any[] = [];
const row = { date_updated: "2026-12-18T10:00:00.000Z", user_updated: { first_name: "Dana", last_name: "Lee" } };

vi.mock("@directus/sdk", () => ({ readItem: (collection: string, id: any, query: any) => ({ op: "readItem", collection, id, query }) }));
vi.mock("#core/server/utils/governing-access", () => ({ requireGoverningManage: async () => {} }));
vi.mock("#core/server/utils/org-context", () => ({ requireOrgId: async () => "org1" }));
vi.mock("#core/server/utils/governing-review", () => ({ editGoverningDocument: (...a: any[]) => (edit as any)(...a) }));

beforeEach(() => {
  edit.mockClear();
  reads.length = 0;
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("defineEventHandler", (f: any) => f);
  vi.stubGlobal("getRouterParam", () => "d1");
  vi.stubGlobal("readBody", async (e: any) => e.body);
  vi.stubGlobal("getTypedDirectus", () => ({ request: async (op: any) => (reads.push(op), row) }));
});

async function patch(body: any) {
  vi.resetModules();
  const h = (await import("#core/server/api/governing/documents/[id].patch")).default as (e: any) => Promise<any>;
  return h({ body });
}

describe("document details save check", () => {
  it("without expect nothing is read and the edit goes through", async () => {
    await patch({ title: "Bylaws" });
    expect(reads).toHaveLength(0);
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it("a matching stamp saves", async () => {
    await patch({ title: "Bylaws", expect: { date_updated: "2026-12-18T10:00:00Z" } });
    expect(reads).toHaveLength(1);
    expect(reads[0].collection).toBe("hoa_governing_documents");
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it("a stale stamp answers 409 with who and when, and writes nothing", async () => {
    await expect(patch({ title: "Bylaws", expect: { date_updated: "2026-12-18T09:00:00Z" } })).rejects.toMatchObject({
      statusCode: 409,
      data: { code: "changed", by: "Dana Lee", at: "2026-12-18T10:00:00.000Z" },
    });
    expect(edit).not.toHaveBeenCalled();
  });

  it("the stamp is not passed into the edit", async () => {
    await patch({ title: "Bylaws", expect: { date_updated: "2026-12-18T10:00:00Z" } });
    expect((edit.mock.calls[0] as any[])[3]).toEqual({ title: "Bylaws" });
  });
});
