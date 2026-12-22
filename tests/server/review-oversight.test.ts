/** R.1 review: a group id from the client must belong to the caller's community. In-memory Directus; made-up ids. */
import { describe, it, expect, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ op: "read", collection, query }),
  createItem: (collection: string, row: any) => ({ op: "create", collection, row }),
  createItems: (collection: string, rows: any[]) => ({ op: "createMany", collection, rows }),
  updateItem: (collection: string, id: string, patch: any) => ({ op: "update", collection, id, patch }),
}));

import { endGroup, setGroupMembers } from "#core/server/utils/oversight";
import { CloseRefusal } from "#core/server/utils/month-close";

function directus(db: Record<string, any[]>) {
  const ok = (row: any, filter: Record<string, any>) =>
    Object.entries(filter).every(([k, v]) => {
      if (!v || typeof v !== "object") return true;
      if ("_eq" in v) return String(row[k]) === String(v._eq);
      if ("_null" in v) return v._null ? row[k] == null : row[k] != null;
      return true;
    });
  return {
    request: async (op: any) => {
      const rows = (db[op.collection] ??= []);
      if (op.op === "read") return rows.filter((r) => ok(r, op.query.filter ?? {}));
      if (op.op === "create") { const row = { id: `n${rows.length + 1}`, ...op.row }; rows.push(row); return row; }
      if (op.op === "update") return Object.assign(rows.find((r) => r.id === op.id), op.patch);
      return [];
    },
  };
}
const ctxA: any = { orgId: "org-A", people: [{ memberId: "m1" }] };

describe("oversight groups of another community", () => {
  it("endGroup refuses a group of community B and changes nothing", async () => {
    const db = { oversight_groups: [{ id: "gB", organization: "org-B", ended_at: null }], oversight_grants: [{ id: "x", organization: "org-B", holder_group: "gB", ended_at: null }] };
    await expect(endGroup(directus(db) as any, ctxA, "u1", "gB")).rejects.toBeInstanceOf(CloseRefusal);
    expect(db.oversight_groups[0].ended_at).toBeNull();
  });
  it("setGroupMembers refuses a group of community B and writes no row", async () => {
    const db: Record<string, any[]> = { oversight_groups: [{ id: "gB", organization: "org-B", ended_at: null }], oversight_group_members: [] };
    await expect(setGroupMembers(directus(db) as any, ctxA, "u1", "gB", ["m1"])).rejects.toBeInstanceOf(CloseRefusal);
    expect(db.oversight_group_members).toHaveLength(0);
  });
  it("its own group still works", async () => {
    const db: Record<string, any[]> = { oversight_groups: [{ id: "gA", organization: "org-A", ended_at: null }], oversight_grants: [] };
    await endGroup(directus(db) as any, ctxA, "u1", "gA");
    expect(db.oversight_groups[0].ended_at).toBeTruthy();
  });
});
