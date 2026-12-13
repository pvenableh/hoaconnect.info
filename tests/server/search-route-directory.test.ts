/**
 * GET /api/search: who gets the Members, Units and Vendors groups. Members and
 * Units follow the directory page's own gate (requireAreaWork on `directory`,
 * the check GET /api/org/directory makes): admin, a manager grant or a helper
 * area. Vendors follow /admin/vendors: admins only. The real gate runs here;
 * only Directus and the access snapshot are stood in for.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

const ORG = "org-1";
const state = vi.hoisted(() => ({
  actors: [] as string[],
  admin: false,
  grants: null as Record<string, boolean> | null,
  helps: [] as string[],
  batches: 0,
}));

vi.mock("@directus/sdk", () => ({ readItems: () => ({}), readItem: () => ({}), updateItem: () => ({}) }));
vi.mock("#core/server/utils/access-snapshot", () => ({
  // A snapshot is present, so the grants and helper areas answer from it, never Directus.
  accessSnapshot: async () => ({ mine: [] }),
  accessRoles: () => ({}),
  managerGrantsFrom: () => state.grants,
  helperAreasFrom: () => state.helps,
  batchWithAccessSnapshot: async (_e: unknown, _org: string, specs: Record<string, unknown>) => {
    state.batches++;
    const rows: Record<string, any[]> = {
      org: [{ modules: ["directory", "vendors", "documents"] }],
      g_members: [{ id: "m1", first_name: "Dana", last_name: "Whitfield", email: "dana@example.test", member_type: "owner" }],
      g_units: [{ id: "u1", unit_number: "Dana 4", occupancy: "owner" }],
      g_vendors: [{ id: "v1", company: "Dana Plumbing", name: "Pat", category: "plumbing" }],
    };
    return Object.fromEntries(Object.keys(specs).map((k) => [k, rows[k] ?? []]));
  },
}));
vi.mock("#core/server/utils/role-context", () => ({ pickMembership: () => null }));

let route: (e: any) => Promise<any>;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "user-1" } }));
  vi.stubGlobal("getUserSession", async () => ({ user: { id: "user-1" } }));
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRolePropertyManager: "role-pm" } }));
  vi.stubGlobal("resolveOrgId", async () => ORG);
  vi.stubGlobal("resolveActors", async () => state.actors);
  vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin: state.admin }));
  const access = await import("#core/server/utils/manager-access");
  vi.stubGlobal("getManagerGrants", access.getManagerGrants);
  vi.stubGlobal("getHelperAreas", access.getHelperAreas);
  vi.stubGlobal("requireAreaWork", access.requireAreaWork);
  route = (await import("#core/server/api/search.get")).default as any;
});

const PEOPLE = ["members", "units", "vendors"];

async function groupsFor(who: { actors: string[]; admin?: boolean; grants?: Record<string, boolean> | null; helps?: string[] }) {
  state.actors = who.actors;
  state.admin = !!who.admin;
  state.grants = who.grants ?? null;
  state.helps = who.helps ?? [];
  const out = await route({ context: {}, node: { req: { url: `/api/search?orgId=${ORG}&q=dana` } }, path: `/api/search?orgId=${ORG}&q=dana` });
  return (out.groups as Array<{ key: string; items: unknown[] }>).map((g) => g.key).filter((k) => PEOPLE.includes(k));
}

beforeEach(() => {
  state.batches = 0;
  vi.stubGlobal("getQuery", () => ({ orgId: ORG, q: "dana" }));
});

describe("GET /api/search — the directory groups follow the directory's gate", () => {
  it("an admin gets Members, Units and Vendors", async () => {
    expect(await groupsFor({ actors: ["admin", "member"], admin: true })).toEqual(["members", "units", "vendors"]);
  });

  it("a board seat holding the directory area gets Members and Units, not Vendors", async () => {
    expect(await groupsFor({ actors: ["member", "board_president"], helps: ["directory"] })).toEqual(["members", "units"]);
  });

  it("a board seat without it gets none of them", async () => {
    expect(await groupsFor({ actors: ["member", "board_president"], helps: ["meetings"] })).toEqual([]);
  });

  it("a property manager with the directory grant gets Members and Units, not Vendors", async () => {
    expect(await groupsFor({ actors: ["property_manager"], grants: { directory: true } })).toEqual(["members", "units"]);
  });

  it("a property manager without it gets none of them", async () => {
    expect(await groupsFor({ actors: ["property_manager"], grants: { directory: false, projects: true } })).toEqual([]);
  });

  it("an owner and a tenant get none of them", async () => {
    expect(await groupsFor({ actors: ["member"] })).toEqual([]);
    expect(await groupsFor({ actors: ["member"], helps: [] })).toEqual([]);
  });

  it("a manager's hits open the manager directory; an admin's open the admin records", async () => {
    state.actors = ["property_manager"];
    state.admin = false;
    state.grants = { directory: true };
    state.helps = [];
    const out = await route({ context: {} });
    const to = (key: string) => out.groups.find((g: any) => g.key === key).items[0].to;
    expect(to("members")).toBe("/manage/directory?q=Dana%20Whitfield");
    expect(to("units")).toBe("/manage/directory?q=Dana%204");
    state.actors = ["admin", "member"];
    state.admin = true;
    const admin = await route({ context: {} });
    expect(admin.groups.find((g: any) => g.key === "members").items[0].to).toBe("/admin/members?member=m1");
  });

  it("asking the gate costs no read beyond the search's one batch", async () => {
    await groupsFor({ actors: ["property_manager"], grants: { directory: true } });
    expect(state.batches).toBe(1);
  });
});
