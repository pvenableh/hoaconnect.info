/**
 * POST /api/org/inquiries/:id/assign and /transition with the save-time check
 * (docs/plan-inbox-and-presence.md §3.2): no `expect` behaves as before, a
 * matching stamp writes, a stale one answers 409 with who and when and writes
 * nothing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const writes: any[] = [];
const reads: any[] = [];
const row = { date_updated: "2026-12-18T10:00:00.000Z", user_updated: { first_name: "Dana", last_name: "Lee" } };
const request = { id: "r1", type: "maintenance", status: "open", metadata: { workflow_state: "open" } };

vi.mock("@directus/sdk", () => ({ readItem: (collection: string, id: any, query: any) => ({ op: "readItem", collection, id, query }) }));
vi.mock("#core/server/utils/area-reads", () => ({ requireOrgId: (v: any) => v }));
vi.mock("#core/server/utils/area-requests", () => ({
  readAreaRequest: async () => ({ request, rows: {} }),
  writeAreaRequest: async (...a: any[]) => (writes.push(a), { id: "r1" }),
}));
vi.mock("#core/server/utils/request-assignees", () => ({ assigneeRoles: () => [], assigneeSpecs: () => ({}), assigneesFrom: () => [{ id: "u1", name: "Sam" }] }));
vi.mock("#core/server/utils/create-as", () => ({ createAs: async () => ({ id: "c1" }) }));
vi.mock("#core/shared/requests/managed", () => ({
  planTransition: () => ({ ok: true, patch: { status: "in_progress" }, comment: "<p>moved</p>" }),
  planClose: () => ({ ok: true, patch: { status: "closed" }, comment: "<p>closed</p>" }),
}));

beforeEach(() => {
  writes.length = 0;
  reads.length = 0;
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("defineEventHandler", (f: any) => f);
  vi.stubGlobal("getRouterParam", () => "r1");
  vi.stubGlobal("readBody", async (e: any) => e.body);
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "me" } }));
  vi.stubGlobal("getTypedDirectus", () => ({ request: async (op: any) => (reads.push(op), row) }));
});

async function call(route: "assign" | "transition", body: any) {
  vi.resetModules();
  const mod = route === "assign" ? await import("#core/server/api/org/inquiries/[id]/assign.post") : await import("#core/server/api/org/inquiries/[id]/transition.post");
  const h = mod.default as (e: any) => Promise<any>;
  return h({ body: { orgId: "org1", ...body } });
}
const cases = [
  ["assign", { userId: "u1" }],
  ["transition", { to: "in_progress" }],
] as const;

describe.each(cases)("%s save check", (route, base) => {
  it("without expect nothing is read and the write goes through", async () => {
    await call(route, base);
    expect(reads).toHaveLength(0);
    expect(writes).toHaveLength(1);
  });

  it("a matching stamp writes", async () => {
    await call(route, { ...base, expect: { date_updated: "2026-12-18T10:00:00Z" } });
    expect(reads[0].collection).toBe("hoa_requests");
    expect(writes).toHaveLength(1);
  });

  it("a stale stamp answers 409 with who and when, and writes nothing", async () => {
    await expect(call(route, { ...base, expect: { date_updated: "2026-12-18T09:00:00Z" } })).rejects.toMatchObject({
      statusCode: 409,
      data: { code: "changed", by: "Dana Lee", at: "2026-12-18T10:00:00.000Z" },
    });
    expect(writes).toHaveLength(0);
  });
});
