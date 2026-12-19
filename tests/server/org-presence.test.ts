/**
 * POST /api/org/presence: staff of the org only; one upsert (update by
 * presence_key, create the first time) and one read of the other fresh rows;
 * `leaving` deletes my row and reads nothing.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  createItem: (c: string, data: any) => ({ op: "create", c, data }),
  updateItems: (c: string, q: any, data: any) => ({ op: "update", c, q, data }),
  deleteItems: (c: string, q: any) => ({ op: "delete", c, q }),
  readItems: (c: string, q: any) => ({ op: "read", c, q }),
}));

let staff: { admin: boolean; board: boolean; manager: boolean };
let existing: boolean;
let others: any[];
let ops: any[];

vi.mock("#core/server/utils/area-reads", () => ({
  requireOrgId: (v: unknown) => {
    if (typeof v !== "string" || !v) throw Object.assign(new Error("orgId"), { statusCode: 400 });
    return v;
  },
}));
vi.mock("#core/server/utils/channel-enrollment", () => ({ isCallerActiveBoardMember: async () => staff.board }));
vi.mock("#core/server/utils/manager-access", () => ({ getManagerGrants: async () => (staff.manager ? {} : null) }));
vi.mock("#core/server/utils/member-names", () => ({
  memberNamesFor: async () => new Map([["u2", "Dana Fox"]]),
}));

vi.stubGlobal("defineEventHandler", (fn: any) => fn);
vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
vi.stubGlobal("readBody", async (e: any) => e.body);
vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: "u1" }));
vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin: staff.admin }));
vi.stubGlobal("getTypedDirectus", () => ({
  request: async (op: any) => {
    ops.push(op);
    if (op.op === "update") return existing ? [{ id: 1 }] : [];
    if (op.op === "read") return others;
    return {};
  },
}));

const route = (await import("../../core/server/api/org/presence.post")).default as any;
const body = { orgId: "o1", target_collection: "hoa_meetings", target_id: "m1" };

beforeEach(() => {
  staff = { admin: true, board: false, manager: false };
  existing = true;
  others = [{ user: { id: "u2", first_name: "D", last_name: "F", avatar: "av" } }];
  ops = [];
});

describe("POST /api/org/presence", () => {
  it("refuses a member who is not staff, writing nothing", async () => {
    staff = { admin: false, board: false, manager: false };
    await expect(route({ body })).rejects.toMatchObject({ statusCode: 403 });
    expect(ops).toHaveLength(0);
  });

  it.each([["admin"], ["board"], ["manager"]])("lets %s in", async (k) => {
    staff = { admin: false, board: false, manager: false, [k]: true } as any;
    await expect(route({ body })).resolves.toHaveProperty("others");
  });

  it("needs a target", async () => {
    await expect(route({ body: { orgId: "o1" } })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("a beat on an existing row is one update and one read, keyed", async () => {
    const res = await route({ body });
    expect(ops.map((o) => o.op)).toEqual(["update", "read"]);
    expect(ops[0].q.filter.presence_key._eq).toBe("o1|u1|hoa_meetings|m1");
    expect(ops[1].q.filter.user._neq).toBe("u1");
    expect(res).toEqual({ others: [{ id: "u2", name: "Dana Fox", avatar: "av" }] });
  });

  it("the first beat creates the row with its key", async () => {
    existing = false;
    await route({ body });
    expect(ops.map((o) => o.op)).toEqual(["update", "create", "read"]);
    expect(ops[1].data).toMatchObject({ presence_key: "o1|u1|hoa_meetings|m1", organization: "o1", user: "u1", target_id: "m1" });
  });

  it("leaving deletes my row and reads nothing", async () => {
    const res = await route({ body: { ...body, leaving: true } });
    expect(ops.map((o) => o.op)).toEqual(["delete"]);
    expect(ops[0].q.filter.presence_key._eq).toBe("o1|u1|hoa_meetings|m1");
    expect(res).toEqual({ others: [] });
  });
});
