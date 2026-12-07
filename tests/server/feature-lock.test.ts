/**
 * The operator lock (docs/spec-calm-shell.md 6f, Q1, Q10): the ops route that
 * writes it, and the server-side refusal when an org admin tries to flip a
 * locked feature.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { opsCan } from "#core/shared/ops/permissions";

type Op = { op: string; collection: string; [k: string]: any };
let ops: Op[];
let org: Record<string, any>;
let isAdmin: boolean;
let begin: ReturnType<typeof vi.fn>;

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query: any) => ({ op: "readItem", collection, id, query }),
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
  updateItem: (collection: string, id: string, payload: any) => ({ op: "updateItem", collection, id, payload }),
  updateItems: (collection: string, keys: any, payload: any) => ({ op: "updateItems", collection, keys, payload }),
}));
vi.mock("#core/server/utils/ops-actions", () => ({
  beginOpsAction: (...a: unknown[]) => begin(...a),
  runOpsAction: async (o: any) => o.perform("key"),
}));

const LOCK = { reason: "Not in your plan", locked_at: "2026-12-06T00:00:00Z", by: "ops-1" };

beforeEach(() => {
  ops = [];
  org = { id: "o1", name: "Harbor", modules: {}, feature_locks: null };
  isAdmin = true;
  begin = vi.fn(async (_e: unknown, schema: any) => ({
    actor: { userId: "ops-1", role: "app_admin", permissions: [] },
    body: { ...schema.parse(bodyIn), reason: bodyIn.reason ?? "Plan excludes it", requestId: "req-12345678" },
  }));
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message || o.statusMessage), o));
  vi.stubGlobal("getRouterParam", (_e: any, k: string) => params[k]);
  vi.stubGlobal("readBody", async () => bodyIn);
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "u1" } }));
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!isAdmin) throw Object.assign(new Error("Admin access required for this operation"), { statusCode: 403 });
    return { isAdmin: true };
  });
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

let bodyIn: Record<string, any> = {};
let params: Record<string, string> = {};
const writes = () => ops.filter((o) => o.op === "updateItem" || o.op === "updateItems");

describe("permission", () => {
  it("features.write belongs to App Admin only", () => {
    expect(opsCan("app_admin", "features.write")).toBe(true);
    expect(opsCan("platform_support", "features.write")).toBe(false);
    expect(opsCan(null, "features.write")).toBe(false);
  });
});

describe("POST /api/ops/communities/:id/feature-lock", () => {
  const run = async () => ((await import("#core/server/api/ops/communities/[id]/feature-lock.post")).default as any)({});

  it("asks for features.write", async () => {
    params = { id: "o1" };
    bodyIn = { key: "ai", locked: true, reason: "Not in your plan" };
    await run();
    expect(begin.mock.calls[0]![2]).toBe("features.write");
  });

  it("locks a key with the reason, the time and the operator", async () => {
    params = { id: "o1" };
    bodyIn = { key: "ai", locked: true, reason: "Not in your plan" };
    const out = await run();
    expect(out.result).toEqual({ key: "ai", locked: true });
    expect(org.feature_locks.ai).toMatchObject({ reason: "Not in your plan", by: "ops-1" });
    expect(org.feature_locks.ai.locked_at).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it("unlocking deletes the key and leaves the others; the last unlock stores null", async () => {
    params = { id: "o1" };
    org.feature_locks = { ai: LOCK, polls: LOCK };
    bodyIn = { key: "ai", locked: false, reason: "Plan changed" };
    await run();
    expect(Object.keys(org.feature_locks)).toEqual(["polls"]);
    bodyIn = { key: "polls", locked: false, reason: "Plan changed" };
    await run();
    expect(org.feature_locks).toBeNull();
  });

  it("is a no-op, not a write, when it is already that way", async () => {
    params = { id: "o1" };
    bodyIn = { key: "ai", locked: false, reason: "Plan changed" };
    expect(await run()).toMatchObject({ unchanged: true });
    expect(writes()).toHaveLength(0);
  });

  it("refuses a key that is not a feature", async () => {
    params = { id: "o1" };
    bodyIn = { key: "finance_level", locked: true, reason: "nope nope" };
    await expect(run()).rejects.toBeTruthy();
    expect(writes()).toHaveLength(0);
  });

  it("does not write when the org cannot be read", async () => {
    params = { id: "o1" };
    vi.stubGlobal("getTypedDirectus", () => ({
      request: async () => {
        throw Object.assign(new Error("directus down"), { response: { status: 503 } });
      },
    }));
    bodyIn = { key: "ai", locked: true, reason: "Not in your plan" };
    await expect(run()).rejects.toThrow("directus down");
  });
});

describe("PATCH /api/hoa/modules/:key (an org admin's switch)", () => {
  const run = async () => ((await import("#core/server/api/hoa/modules/[key].patch")).default as any)({ context: {} });

  it("merges one key and answers with the full map", async () => {
    params = { key: "polls" };
    org.modules = { feed: false };
    bodyIn = { orgId: "o1", enabled: false };
    expect(await run()).toEqual({ modules: { feed: false, polls: false }, changed: true });
    expect(org.modules).toEqual({ feed: false, polls: false });
  });

  it("two switches saved at the same moment both stick", async () => {
    org.modules = {};
    // Each request carries its own key and body; reads are slow copies, so
    // without one-at-a-time saves both would merge into the same stale map.
    vi.stubGlobal("readBody", async (e: any) => e.body);
    vi.stubGlobal("getRouterParam", (e: any, k: string) => e.params[k]);
    vi.stubGlobal("getTypedDirectus", () => ({
      request: async (d: Op) => {
        ops.push(d);
        if (d.op === "readItem") {
          const copy = structuredClone(org);
          await new Promise((r) => setTimeout(r, 5));
          return copy;
        }
        if (d.op === "updateItem") Object.assign(org, d.payload);
        return org;
      },
    }));
    const handler = (await import("#core/server/api/hoa/modules/[key].patch")).default as any;
    await Promise.all([
      handler({ context: {}, params: { key: "polls" }, body: { orgId: "o1", enabled: false } }),
      handler({ context: {}, params: { key: "feed" }, body: { orgId: "o1", enabled: false } }),
    ]);
    expect(org.modules).toEqual({ polls: false, feed: false });
  });

  it("the done-when: an admin flipping a LOCKED key gets 403 with the reason, nothing written", async () => {
    params = { key: "ai" };
    org.feature_locks = { ai: LOCK };
    bodyIn = { orgId: "o1", enabled: true };
    await expect(run()).rejects.toMatchObject({ statusCode: 403, data: { feature: "ai", state: "locked", reason: "Not in your plan" } });
    expect(writes()).toHaveLength(0);
  });

  it("a locked parent blocks its children too", async () => {
    params = { key: "ai_draft" };
    org.feature_locks = { ai: LOCK };
    bodyIn = { orgId: "o1", enabled: false };
    await expect(run()).rejects.toMatchObject({ statusCode: 403, data: { via: "ai" } });
    expect(writes()).toHaveLength(0);
  });

  it("a lock on one key leaves the others switchable", async () => {
    params = { key: "polls" };
    org.feature_locks = { ai: LOCK };
    bodyIn = { orgId: "o1", enabled: false };
    expect((await run()).changed).toBe(true);
  });

  it("refuses a body that carries feature_locks or a whole modules map", async () => {
    params = { key: "polls" };
    bodyIn = { orgId: "o1", enabled: false, feature_locks: {} };
    await expect(run()).rejects.toMatchObject({ statusCode: 400 });
    bodyIn = { orgId: "o1", modules: { ai: true } };
    await expect(run()).rejects.toMatchObject({ statusCode: 400 });
    expect(writes()).toHaveLength(0);
  });

  it("refuses a non-admin, an unknown key and the finance level key", async () => {
    params = { key: "polls" };
    bodyIn = { orgId: "o1", enabled: false };
    isAdmin = false;
    await expect(run()).rejects.toMatchObject({ statusCode: 403 });
    isAdmin = true;
    for (const key of ["finance_level", "nonsense"]) {
      params = { key };
      await expect(run()).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(writes()).toHaveLength(0);
  });

  it("switching ai_notices off expires the community's pending proposals once (Q8)", async () => {
    params = { key: "ai_notices" };
    bodyIn = { orgId: "o1", enabled: false };
    await run();
    const expire = ops.find((o) => o.op === "updateItems")!;
    expect(expire.collection).toBe("ai_actions");
    expect(JSON.stringify(expire.keys)).toContain("pending");
    // Already off: no second sweep.
    ops = [];
    await run();
    expect(ops.find((o) => o.op === "updateItems")).toBeUndefined();
  });

  it("switching an unrelated key off expires nothing", async () => {
    params = { key: "polls" };
    bodyIn = { orgId: "o1", enabled: false };
    await run();
    expect(ops.find((o) => o.op === "updateItems")).toBeUndefined();
  });
});
