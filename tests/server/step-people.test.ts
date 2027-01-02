/** Who can be told of a project's step: only people who can open it. Made-up data. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ rows: {} as Record<string, any[]>, reads: 0 }));
vi.mock("#core/server/utils/directus-graphql", async (orig) => ({ ...(await orig<object>()), readItemsBatch: async () => (db.reads++, db.rows) }));
vi.mock("#core/server/utils/task-links", () => ({
  requireOrgMembers: async (_o: string, ids: string[]) => {
    if (ids.includes("stranger")) throw Object.assign(new Error("no"), { statusCode: 404 });
  },
}));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.message), e));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleHoaAdmin: "r-admin", directusRolePropertyManager: "r-manager" } }));

const { requireStepReaders, readStepPeople } = await import("#core/server/utils/step-people");
const { canOpenStep } = await import("#core/shared/projects/step-people");
const route = (await import("#core/server/api/org/projects/step-people.get")).default as any;

const ORG = "o1";
const member = (user: string, over: object = {}) => ({ id: `m-${user}`, status: "active", role: null, user: { id: user, first_name: user }, board_member_terms: [], ...over });
const term = (over: object = {}) => ({ board_member_terms: [{ title: "treasurer", status: "published", term_start: "2020-01-01", term_end: null, ...over }] });
const grant = (over: object) => ({ organization: ORG, area: "projects", member: null, team: null, starts_at: "2020-01-01T00:00:00Z", ends_at: null, ...over });

beforeEach(() => {
  db.reads = 0;
  db.rows = {
    people: [
      member("admin", { role: "r-admin" }),
      member("manager", { role: "r-manager", manager_permissions: { projects: true } }),
      member("bookkeeper", { role: "r-manager", manager_permissions: { finance: true } }),
      member("helper"),
      member("meetings-helper"),
      member("paused-helper"),
      member("teammate"),
      member("maker", term()),
      member("seat", term()),
      member("old-seat", term({ term_end: "2021-01-01" })),
      member("owner"),
    ],
    teams: [{ user: "teammate", role: "member", team: { id: "t1", status: "active", organization: ORG } }],
    restrictions: [{ member: "m-paused-helper", starts_at: "2020-01-01T00:00:00Z", ends_at: null, lifted_at: null }],
    grants: [grant({ member: "m-helper" }), grant({ member: "m-paused-helper" }), grant({ member: "m-meetings-helper", area: "meetings" })],
  };
});

const WORKS = ["admin", "manager", "helper", "teammate"];
const can = async (on: { shown: boolean; staffStep: boolean }) => (await readStepPeople(ORG, "maker")).filter((p) => canOpenStep(p, on)).map((p) => p.id);

describe("who can open a step", () => {
  it("an ordinary step on a shown project: everyone", async () => {
    expect(await can({ shown: true, staffStep: false })).toHaveLength(11);
  });
  it("a payment or notice step on a shown project: whoever works projects, and every board seat", async () => {
    expect(await can({ shown: true, staffStep: true })).toEqual([...WORKS, "maker", "seat"]);
  });
  it("anything on a hidden project: whoever works projects, and the seat that made it", async () => {
    expect(await can({ shown: false, staffStep: false })).toEqual([...WORKS, "maker"]);
    expect(await can({ shown: false, staffStep: true })).toEqual([...WORKS, "maker"]);
  });
});

describe("choosing who is told", () => {
  const ask = (id: string, staffStep: boolean, shown: boolean) => requireStepReaders(ORG, [{ id, staffStep }], { shown, maker: "maker" });
  it("refuses someone who cannot open the step, and someone from elsewhere", async () => {
    await expect(ask("owner", true, true)).rejects.toMatchObject({ statusCode: 400, data: { reason: "cannot_open" } });
    await expect(ask("seat", false, false)).rejects.toMatchObject({ statusCode: 400 });
    await expect(ask("stranger", false, true)).rejects.toMatchObject({ statusCode: 404 });
    await ask("seat", true, true);
    await ask("maker", true, false);
  });
  it("reads no one's standing for a step any member can open", async () => {
    await ask("owner", false, true);
    await requireStepReaders(ORG, [], { shown: false, maker: null });
    expect(db.reads).toBe(0);
  });
});

describe("the list", () => {
  const ask = (query: object) => route({ query: { orgId: ORG, ...query } });
  const gate = vi.fn(async (..._a: any[]) => ({ userId: "seat" }));
  beforeEach(() => {
    gate.mockClear();
    vi.stubGlobal("getQuery", (e: any) => e.query);
    vi.stubGlobal("requirePaperWizard", gate);
    vi.stubGlobal("getProjectAccess", async () => ({}));
    vi.stubGlobal("getProjectMeta", async (id: string) => ({ id, organization: id === "theirs" ? "o2" : ORG, team: "t1", member_visible: false, created_by: "maker" }));
  });
  const hidden = (r: any) => r.people.filter((p: any) => p.hidden).map((p: any) => p.id);
  it("goes by who made the project, or by the caller for one not made yet", async () => {
    expect(hidden(await ask({ project: "p1" }))).toEqual([...WORKS, "maker"]);
    expect(gate).toHaveBeenLastCalledWith(expect.anything(), ORG, { team: "t1" });
    expect(hidden(await ask({}))).toEqual([...WORKS, "seat"]);
  });
  it("is for whoever may use the wizard, and never another community's project", async () => {
    await expect(ask({ project: "theirs" })).rejects.toMatchObject({ statusCode: 404 });
    gate.mockRejectedValueOnce(Object.assign(new Error("no"), { statusCode: 403 }));
    await expect(ask({})).rejects.toMatchObject({ statusCode: 403 });
    expect(db.reads).toBe(0);
  });
});
