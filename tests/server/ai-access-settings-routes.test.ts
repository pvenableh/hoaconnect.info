/**
 * The AI access settings routes (docs/plan-ai-access.md §4 P3).
 *
 * Real: the routes, the gate, the access snapshot and the resolver. Stubbed:
 * Directus. `rows` answers each batched spec by its filter's organization and
 * member id, so a member of another community can only be missed by the filter.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query?: unknown) => ({ op: "readOne", collection, id, query }),
  readItems: (collection: string, query?: unknown) => ({ op: "read", collection, query }),
  updateItem: (collection: string, id: string, payload: unknown) => ({ op: "updateOne", collection, id, payload }),
}));

const A = "org-a";
const B = "org-b";
const HOA_ADMIN = "r-hoa-admin";
const MEMBER = "r-member";
const PM = "r-pm";
const APP_ADMIN = "r-app-admin";

type Row = Record<string, any>;
let me: { id: string; role: string } | null;
let members: Row[];
let terms: Row[];
let orgs: Record<string, Row>;
let writes: Row[];
let batches: number;

const member = (id: string, org: string, extra: Row = {}): Row => ({
  id,
  organization: org,
  status: "active",
  role: MEMBER,
  member_type: "owner",
  first_name: id,
  last_name: "Person",
  user: { id: `u-${id}`, role: MEMBER },
  units: [],
  ai_access: null,
  ...extra,
});

beforeEach(() => {
  vi.resetModules();
  me = { id: "u-admin", role: MEMBER };
  writes = [];
  batches = 0;
  orgs = {
    [A]: { id: A, modules: {}, feature_locks: null, ai_access: null, billing_account: null },
    [B]: { id: B, modules: {}, feature_locks: null, ai_access: null, billing_account: null },
  };
  members = [
    member("admin", A, { role: HOA_ADMIN }),
    member("pres", A),
    member("owner", A),
    member("tenant", A, { member_type: "tenant" }),
    member("manager", A, { role: PM, member_type: "non_resident" }),
    member("gone", A, { status: "inactive" }),
    member("other", B),
  ];
  terms = [{ hoa_member: "pres", title: "president", status: "published", term_start: null, term_end: null }];

  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("readBody", async (e: any) => e?.__body);
  vi.stubGlobal("getRouterParam", (e: any, k: string) => e?.__params?.[k]);
  vi.stubGlobal("requireUserSession", async () => {
    if (!me) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: me };
  });
  vi.stubGlobal("getUserSession", async () => (me ? { user: me } : {}));
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: { directusRoleAppAdmin: APP_ADMIN, directusRoleHoaAdmin: HOA_ADMIN, directusRolePropertyManager: PM },
  }));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.op === "updateOne") {
        writes.push(op);
        return { id: op.id };
      }
      return op.op === "readOne" ? orgs[op.id] : [];
    },
  }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches += 1;
    return Object.fromEntries(Object.entries(specs).map(([key, spec]) => [key, rows(spec)]));
  });
});

/** Enough of the filters these reads use. */
function rows(spec: Row): Row[] {
  const f = spec.filter ?? {};
  if (spec.collection === "hoa_organizations") return [orgs[f.id._eq]].filter(Boolean) as Row[];
  if (spec.collection === "hoa_members") {
    const myself = f.user?._eq;
    return members.filter(
      (m) =>
        m.organization === f.organization?._eq &&
        (!myself || m.user.id === myself) &&
        (!f.id || m.id === f.id._eq) &&
        (!f.status || m.status === f.status._eq),
    );
  }
  if (spec.collection === "hoa_board_members") {
    const who = f._and?.[0]?.hoa_member ?? {};
    const org = who.organization?._eq;
    return terms.filter((t) => {
      const m = members.find((x) => x.id === t.hoa_member)!;
      return (!org || m.organization === org) && (!who.id || m.id === who.id._eq) && (!who.user || m.user.id === who.user._eq);
    });
  }
  return [];
}

async function load() {
  const admin = await import("#core/server/utils/admin-auth");
  const snap = await import("#core/server/utils/access-snapshot");
  vi.stubGlobal("checkAdminAccess", admin.checkAdminAccess);
  vi.stubGlobal("accessSnapshot", snap.accessSnapshot);
  vi.stubGlobal("batchWithAccessSnapshot", snap.batchWithAccessSnapshot);
  vi.stubGlobal("getHelperAreas", async () => []);
  return {
    get: (await import("#core/server/api/org/ai-access.get")).default as any,
    patch: (await import("#core/server/api/org/ai-access.patch")).default as any,
    memberPatch: (await import("#core/server/api/org/members/[id]/ai-access.patch")).default as any,
  };
}

const ev = (extra: Row = {}) => ({ context: {}, ...extra }) as any;
const get = (orgId: string, m?: string) => ev({ __query: { orgId, ...(m ? { member: m } : {}) } });
const set = (id: string, override: unknown, orgId = A) => ev({ __params: { id }, __body: { orgId, override } });

describe("who may call them", () => {
  it("401 without a session", async () => {
    me = null;
    const r = await load();
    await expect(r.get(get(A))).rejects.toMatchObject({ statusCode: 401 });
    await expect(r.patch(ev({ __body: { orgId: A, audiences: { ask: [] } } }))).rejects.toMatchObject({ statusCode: 401 });
    await expect(r.memberPatch(set("owner", null))).rejects.toMatchObject({ statusCode: 401 });
  });

  it.each(["pres", "owner", "manager"])("403 for %s: not an admin or the account owner", async (who) => {
    me = { id: `u-${who}`, role: MEMBER };
    const r = await load();
    await expect(r.get(get(A))).rejects.toMatchObject({ statusCode: 403 });
    await expect(r.patch(ev({ __body: { orgId: A, audiences: { ask: [] } } }))).rejects.toMatchObject({ statusCode: 403 });
    await expect(r.memberPatch(set("tenant", { ask: "deny" }))).rejects.toMatchObject({ statusCode: 403 });
    expect(writes).toEqual([]);
  });

  it("the billing account owner may, without being an admin", async () => {
    me = { id: "u-owner", role: MEMBER };
    orgs[A]!.billing_account = { id: "acct", owner: "u-owner" };
    const r = await load();
    await expect(r.get(get(A))).resolves.toMatchObject({ policy: { v: 1 } });
  });

  it("an admin of another community may not", async () => {
    const r = await load();
    await expect(r.get(get(B))).rejects.toMatchObject({ statusCode: 403 });
    await expect(r.memberPatch(set("other", { ask: "deny" }, B))).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("GET /api/org/ai-access", () => {
  it("returns the policy, the head counts, the overrides with names and the people, from one batch", async () => {
    members.find((m) => m.id === "tenant")!.ai_access = { ask: "deny" };
    const r = await load();
    const out = await r.get(get(A));
    expect(out.policy.audiences.ask).toEqual(["everyone"]);
    expect(out.counts).toMatchObject({ everyone: 5, officers: 1, board: 1, management: 1, tenants: 1 });
    expect(out.overrides).toEqual([{ id: "tenant", name: "tenant Person", override: { ask: "deny" } }]);
    expect(out.people.map((p: Row) => p.id).sort()).toEqual(["admin", "manager", "owner", "pres", "tenant"]);
    expect(batches).toBe(1);
  });

  it("one member: another community's is 404", async () => {
    const r = await load();
    await expect(r.get(get(A, "other"))).rejects.toMatchObject({ statusCode: 404 });
    await expect(r.get(get(A, "owner"))).resolves.toMatchObject({ person: { id: "owner", admin: false } });
  });
});

describe("PATCH /api/org/ai-access", () => {
  it("merges the surfaces sent onto the stored policy and drops unknown groups", async () => {
    orgs[A]!.ai_access = { v: 1, audiences: { draft: ["officers"] }, member_monthly_credits: 50 };
    const r = await load();
    const out = await r.patch(ev({ __body: { orgId: A, audiences: { ask: ["board", "wizards"] } } }));
    expect(out.policy.audiences.ask).toEqual(["board"]);
    expect(out.policy.audiences.draft).toEqual(["officers"]);
    expect(out.policy.member_monthly_credits).toBe(50);
    expect(writes).toEqual([{ op: "updateOne", collection: "hoa_organizations", id: A, payload: { ai_access: out.policy } }]);
  });

  it.each([
    ["no audiences", {}],
    ["nothing named", { audiences: {} }],
    ["an unknown surface", { audiences: { everything: ["board"] } }],
    ["a string instead of a list", { audiences: { ask: "everyone" } }],
  ])("400 on %s", async (_name, body) => {
    const r = await load();
    await expect(r.patch(ev({ __body: { orgId: A, ...body } }))).rejects.toMatchObject({ statusCode: 400 });
    expect(writes).toEqual([]);
  });
});

describe("PATCH /api/org/members/:id/ai-access", () => {
  it("writes an override, and null clears it", async () => {
    const r = await load();
    await r.memberPatch(set("pres", { assistant: "deny" }));
    await r.memberPatch(set("pres", null));
    expect(writes.map((w) => [w.id, w.payload])).toEqual([
      ["pres", { ai_access: { assistant: "deny" } }],
      ["pres", { ai_access: null }],
    ]);
  });

  it("404 for a member of another community, whatever the body says", async () => {
    const r = await load();
    await expect(r.memberPatch(set("other", { ask: "deny" }))).rejects.toMatchObject({ statusCode: 404 });
    expect(writes).toEqual([]);
  });

  it("refuses an admin row", async () => {
    const r = await load();
    await expect(r.memberPatch(set("admin", { ask: "deny" }))).rejects.toMatchObject({ statusCode: 409 });
    expect(writes).toEqual([]);
  });

  it("refuses a platform App Admin's row", async () => {
    members.find((m) => m.id === "owner")!.user.role = APP_ADMIN;
    const r = await load();
    await expect(r.memberPatch(set("owner", { ask: "deny" }))).rejects.toMatchObject({ statusCode: 409 });
  });

  it.each([
    ["owner", { assistant: "allow" }],
    ["tenant", { director: "allow" }],
    ["manager", { director: "allow" }],
    ["gone", { ask: "allow" }],
    ["gone", { "*": "allow" }],
  ])("refuses a surface above %s's ceiling: %j", async (id, override) => {
    const r = await load();
    await expect(r.memberPatch(set(id, override))).rejects.toMatchObject({ statusCode: 400 });
    expect(writes).toEqual([]);
  });

  it("400 on a value that is not allow or deny, or an unknown key", async () => {
    const r = await load();
    await expect(r.memberPatch(set("owner", { ask: "yes" }))).rejects.toMatchObject({ statusCode: 400 });
    await expect(r.memberPatch(set("owner", { nope: "deny" }))).rejects.toMatchObject({ statusCode: 400 });
  });
});
