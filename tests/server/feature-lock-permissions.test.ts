/**
 * P3r permission check: who may write a feature lock and who may flip a switch,
 * with the REAL guards (beginOpsAction, requireOpsPermission, requireAdminAccess,
 * adminFrom) and only Directus, the audit log and the session stubbed.
 *
 *   caller            feature-lock.post        PATCH /api/hoa/modules/:key
 *   HOA Admin         403 (staff only)         allowed, unless locked (403)
 *   board seat        403 (staff only)         403 (admin only)
 *   Platform Support  403 (no features.write)  not an admin of the org: 403
 *   operator (App Admin)  allowed              allowed as an admin, still refused on a locked key
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { AccessBase } from "#core/server/utils/access-snapshot";

const ROLE = { appAdmin: "r-app", support: "r-support", hoaAdmin: "r-hoa", member: "r-member" };
type Op = { op: string; collection: string; [k: string]: any };
let ops: Op[];
let org: Record<string, any>;
let session: any;
let mine: AccessBase["mine"];

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query: any) => ({ op: "readItem", collection, id, query }),
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
  updateItem: (collection: string, id: string, payload: any) => ({ op: "updateItem", collection, id, payload }),
  updateItems: (collection: string, keys: any, payload: any) => ({ op: "updateItems", collection, keys, payload }),
}));
vi.mock("#core/server/utils/rate-limit", () => ({ rateLimit: () => true, clientIp: () => "127.0.0.1" }));
vi.mock("#core/server/utils/ops-audit", () => ({
  findOpsAuditEntry: async () => null,
  writeOpsAuditEntry: async () => ({ id: "audit-1" }),
}));
vi.mock("#core/server/utils/access-snapshot", async (orig) => ({
  ...((await orig()) as object),
  accessSnapshot: async () => ({ userId: session?.user?.id, orgId: "o1", mine, teams: [], restrictions: [], areaGrants: [] }),
}));

let body: Record<string, any> = {};
let params: Record<string, string> = {};
const LOCK = { reason: "Not in your plan", locked_at: "2026-12-06T00:00:00Z", by: "ops-1" };
const REQ = { reason: "Plan excludes it", requestId: "req-12345678", confirmed: true };
const as = (roleId: string, member?: AccessBase["mine"][number]) => {
  session = { user: { id: "u1", role: roleId } };
  mine = member ? [member] : [];
};
const writes = () => ops.filter((o) => o.op === "updateItem" || o.op === "updateItems");

beforeEach(async () => {
  ops = [];
  org = { id: "o1", name: "Harbor", modules: {}, feature_locks: null };
  body = {};
  params = { id: "o1" };
  vi.resetModules();
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message || o.statusMessage), o));
  vi.stubGlobal("getRouterParam", (_e: any, k: string) => params[k]);
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("getUserSession", async () => session);
  vi.stubGlobal("requireUserSession", async () => {
    if (!session?.user?.id) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return session;
  });
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: {
      directusRoleAppAdmin: ROLE.appAdmin,
      directusRolePlatformSupport: ROLE.support,
      directusRoleHoaAdmin: ROLE.hoaAdmin,
    },
  }));
  vi.stubGlobal("requireAdminAccess", (await import("#core/server/utils/admin-auth")).requireAdminAccess);
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (d: Op) => {
      ops.push(d);
      if (d.op === "readItem") return org;
      if (d.op === "updateItem") {
        Object.assign(org, d.payload);
        return org;
      }
      return [];
    },
  }));
});

const lockRoute = async () => (await import("#core/server/api/ops/communities/[id]/feature-lock.post")).default as any;
const saveRoute = async () => (await import("#core/server/api/hoa/modules/[key].patch")).default as any;
const member = (role: string) => ({ id: "m1", status: "active", role, manager_permissions: null, board_member_terms: [] }) as any;

describe("POST /api/ops/communities/:id/feature-lock", () => {
  const ask = { key: "ai", locked: true, ...REQ };

  it("refuses an HOA Admin of the community", async () => {
    as(ROLE.hoaAdmin, member(ROLE.hoaAdmin));
    body = ask;
    await expect((await lockRoute())({})).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toHaveLength(0);
  });

  it("refuses a seated board member (an ordinary member role)", async () => {
    as(ROLE.member, member(ROLE.member));
    body = ask;
    await expect((await lockRoute())({})).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toHaveLength(0);
  });

  it("refuses Platform Support: it reads and supports, it does not lock", async () => {
    as(ROLE.support);
    body = ask;
    await expect((await lockRoute())({})).rejects.toMatchObject({ statusCode: 403, message: "Your HOA Connect role can't do this" });
    expect(writes()).toHaveLength(0);
  });

  it("refuses a signed-out caller with 401", async () => {
    session = null;
    body = ask;
    await expect((await lockRoute())({})).rejects.toMatchObject({ statusCode: 401 });
  });

  it("lets the operator (App Admin) lock, and writes the lock", async () => {
    as(ROLE.appAdmin);
    body = ask;
    const out = await (await lockRoute())({});
    expect(out).toMatchObject({ ok: true, action: "feature_lock" });
    expect(org.feature_locks.ai).toMatchObject({ reason: "Plan excludes it", by: "u1" });
  });

  it("refuses a lock with no reason or without the confirmation", async () => {
    as(ROLE.appAdmin);
    body = { key: "ai", locked: true, requestId: REQ.requestId, confirmed: true, reason: "" };
    await expect((await lockRoute())({})).rejects.toMatchObject({ statusCode: 400 });
    body = { ...ask, confirmed: false };
    await expect((await lockRoute())({})).rejects.toMatchObject({ statusCode: 400 });
    expect(writes()).toHaveLength(0);
  });
});

describe("PATCH /api/hoa/modules/:key", () => {
  const flip = { orgId: "o1", enabled: false };

  it("lets an HOA Admin switch an unlocked feature", async () => {
    as(ROLE.hoaAdmin, member(ROLE.hoaAdmin));
    params = { key: "polls" };
    body = flip;
    expect(await (await saveRoute())({ context: {} })).toMatchObject({ changed: true, modules: { polls: false } });
  });

  it("refuses an HOA Admin on a locked feature, and on its children", async () => {
    as(ROLE.hoaAdmin, member(ROLE.hoaAdmin));
    org.feature_locks = { ai: LOCK };
    for (const key of ["ai", "ai_ask"]) {
      params = { key };
      body = { orgId: "o1", enabled: true };
      await expect((await saveRoute())({ context: {} })).rejects.toMatchObject({ statusCode: 403, data: { state: "locked" } });
    }
    expect(writes()).toHaveLength(0);
  });

  it("refuses a board seat who is not an admin", async () => {
    as(ROLE.member, member(ROLE.member));
    params = { key: "polls" };
    body = flip;
    await expect((await saveRoute())({ context: {} })).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toHaveLength(0);
  });

  it("refuses Platform Support on the org route (not an admin of any community)", async () => {
    as(ROLE.support);
    params = { key: "polls" };
    body = flip;
    await expect((await saveRoute())({ context: {} })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("does not let the operator walk through a lock on the org route either", async () => {
    as(ROLE.appAdmin);
    org.feature_locks = { polls: LOCK };
    params = { key: "polls" };
    body = { orgId: "o1", enabled: true };
    await expect((await saveRoute())({ context: {} })).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toHaveLength(0);
  });

  it("refuses a signed-out caller with 401", async () => {
    session = null;
    params = { key: "polls" };
    body = flip;
    await expect((await saveRoute())({ context: {} })).rejects.toMatchObject({ statusCode: 401 });
  });
});
