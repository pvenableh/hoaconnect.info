/**
 * The community's default audience for board meetings and applying it to the
 * existing ones (docs/spec-meeting-audience.md): admins only, one key merged
 * into `modules`, a stale count refused, and what an owner, a tenant and a
 * board seat then get from the member list.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const M = { open: uuid(4001), nul: uuid(4002), draft: uuid(4003), board: uuid(4004), tenants: uuid(4005), annual: uuid(4006), theirs: uuid(4007) };
const WHO = {
  admin: PERSONAS.admin as Who,
  manager: { ...PERSONAS.manager, grants: { meetings: true } } as Who,
  board: { ...PERSONAS.board, residency: "tenant" } as Who,
  owner: { ...PERSONAS.owner, residency: "owner" } as Who,
  tenant: { userId: uuid(9), memberId: uuid(19), residency: "tenant" } as Who,
  nobody: PERSONAS.nobody as Who,
};
const meeting = (id: string, target_audience: string | null, over = {}) => ({ id, organization: ORG, title: "M", type: "board", status: "completed", meeting_date: "2026-01-01T00:00:00Z", is_published: true, target_audience, ...over });
const bell = (id: number, item: string, recipient: string, status = "inbox") => ({ id, collection: "hoa_meetings", item, recipient, status });

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_members: base.hoa_members!.map((m) => ({ ...m, member_type: m.id === ID.memberBob ? "tenant" : "owner", units: [] })),
    hoa_meetings: [
      meeting(M.open, "all"),
      meeting(M.nul, null),
      meeting(M.draft, "all", { is_published: false }),
      meeting(M.board, "board_members"),
      meeting(M.tenants, "tenants"),
      meeting(M.annual, "all", { type: "annual" }),
      meeting(M.theirs, "all", { organization: OTHER }),
    ],
    directus_notifications: [bell(1, M.open, ID.userBob), bell(2, M.open, ID.userAnn), bell(3, M.annual, ID.userBob), bell(4, M.open, ID.userAdmin)],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
type Call = (o: { query?: any; body?: any; params?: any }) => Promise<any>;
const route = async (path: string): Promise<Call> => {
  const handler = (await import(/* @vite-ignore */ path)).default as (e: any) => Promise<any>;
  return (o) => handler(ev(o));
};
let get: Call, patch: Call, apply: Call, mine: Call, edit: Call;
const audienceOf = (id: string) => state.db.hoa_meetings!.find((m) => m.id === id)!.target_audience;
const modulesOf = () => state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules;
const inbox = () => state.db.directus_notifications!.filter((n) => n.status === "inbox").map((n) => n.id);

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!state.who.admin) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
  });
  vi.stubGlobal("requireAreaWork", async (_e: any, _o: string, area: string) => {
    if (!state.who.admin && !state.who.grants?.[area]) throw Object.assign(new Error("No"), { statusCode: 403 });
  });
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleHoaAdmin: "r-admin", directusRolePropertyManager: "r-pm" } }));
  get = await route("#core/server/api/org/meetings/audience-default/index.get");
  patch = await route("#core/server/api/org/meetings/audience-default/index.patch");
  apply = await route("#core/server/api/org/meetings/audience-default/apply.post");
  mine = await route("#core/server/api/org/meetings/mine.get");
  edit = await route("#core/server/api/org/meetings/[id].patch");
});
beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  state.db.hoa_members!.find((m) => m.id === ID.memberAdmin)!.role = "r-admin";
});

describe("the setting", () => {
  it("is an admin's: 401 signed out, 403 for the board, a manager and members, writing nothing", async () => {
    const calls: Array<() => Promise<any>> = [
      () => get({ query: { orgId: ORG } }),
      () => patch({ body: { orgId: ORG, audience: "all" } }),
      () => apply({ body: { orgId: ORG, audience: "owners", count: 3 } }),
    ];
    const before = JSON.stringify(state.db);
    for (const [who, statusCode] of [[WHO.nobody, 401], [WHO.board, 403], [WHO.manager, 403], [WHO.owner, 403], [WHO.tenant, 403]] as const) {
      state.who = who;
      for (const call of calls) await expect(call()).rejects.toMatchObject({ statusCode });
    }
    expect(JSON.stringify(state.db)).toBe(before);
  });

  it("starts at owners and counts the board meetings that differ, drafts included, this community's only", async () => {
    expect(await get({ query: { orgId: ORG } })).toEqual({ audience: "owners", total: 5, wouldChange: 3 });
  });

  it("merges one key into modules and changes no meeting", async () => {
    const r = await patch({ body: { orgId: ORG, audience: "all" } });
    expect(r).toMatchObject({ audience: "all", wouldChange: 0 });
    expect(modulesOf()).toEqual({ board: true, meeting_audience_default: "all" });
    expect(audienceOf(M.open)).toBe("all");
    await expect(patch({ body: { orgId: ORG, audience: "public" } })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("applying it to existing meetings", () => {
  it("refuses a stale count or a setting that changed, writing nothing", async () => {
    await expect(apply({ body: { orgId: ORG, audience: "owners", count: 2 } })).rejects.toMatchObject({ statusCode: 409, data: { wouldChange: 3 } });
    await expect(apply({ body: { orgId: ORG, audience: "all", count: 3 } })).rejects.toMatchObject({ statusCode: 409 });
    expect(audienceOf(M.open)).toBe("all");
  });

  it("changes the counted meetings, and then a tenant no longer gets them while an owner and the board do", async () => {
    const ids = async (who: Who) => {
      state.who = who;
      return ((await mine({ query: { orgId: ORG } })).meetings as any[]).map((m) => m.id).sort();
    };
    expect(await ids(WHO.tenant)).toEqual([M.open, M.nul, M.tenants, M.annual].sort());
    state.who = WHO.admin;
    expect(await apply({ body: { orgId: ORG, audience: "owners", count: 3 } })).toEqual({ changed: 3, audience: "owners" });
    expect([M.open, M.nul, M.draft].map(audienceOf)).toEqual(["owners", "owners", "owners"]);
    expect([M.board, M.tenants, M.annual, M.theirs].map(audienceOf)).toEqual(["board_members", "tenants", "all", "all"]);
    expect(await ids(WHO.tenant)).toEqual([M.tenants, M.annual].sort());
    expect(await ids(WHO.owner)).toEqual([M.open, M.nul, M.annual].sort());
    expect(await ids(WHO.board)).toEqual([M.open, M.nul, M.board, M.tenants, M.annual].sort());
  });

  it("takes back the unread notices of people it no longer reaches, and no others", async () => {
    await apply({ body: { orgId: ORG, audience: "owners", count: 3 } });
    expect(inbox()).toEqual([2, 3, 4]);
  });
});

it("narrowing one meeting in its editor takes back the same notices", async () => {
  const body = { orgId: ORG, title: "M", type: "board", status: "completed", meeting_date: null, is_published: true };
  await edit({ params: { id: M.open }, body: { ...body, target_audience: "all" } });
  expect(inbox()).toEqual([1, 2, 3, 4]);
  await edit({ params: { id: M.open }, body: { ...body, target_audience: "owners" } });
  expect(inbox()).toEqual([2, 3, 4]);
});
