/**
 * Who a comment's @ list offers (GET /api/org/comments/mentionable): exactly
 * the people an @mention there would reach, which is commentReaders' answer.
 * Against the in-memory community with the real access rules.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, RELATIONS, ROLES, WHO, ideasDb, readSpec, type Db } from "./__fixtures__/ideas-db";

RELATIONS.hoa_requests = { member: "hoa_members" };
RELATIONS.payment_requests = { member: "hoa_members" };
RELATIONS.hoa_member_restrictions = { member: "hoa_members" };

const { commentReaders } = await import("#core/server/utils/comment-access");

const APP_ADMIN = "role-app-admin";
let db: Db;
let batches: string[][];
let user: { id: string; role?: string } | null;

vi.stubGlobal("defineEventHandler", (fn: any) => fn);
vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
vi.stubGlobal("getQuery", (e: any) => e.query);
vi.stubGlobal("requireUserSession", async () => {
  if (!user) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
  return { user };
});
vi.stubGlobal("isAppAdminSession", (s: any) => s?.user?.role === APP_ADMIN);
vi.stubGlobal("useRuntimeConfig", () => ({
  public: { directusRoleAppAdmin: APP_ADMIN, directusRoleHoaAdmin: ROLES.hoaAdmin, directusRolePropertyManager: ROLES.propertyManager },
}));
vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
  batches.push(Object.keys(specs));
  return Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, readSpec(db, s)]));
});

const route = (await import("../../core/server/api/org/comments/mentionable.get")).default as any;

beforeEach(() => {
  batches = [];
  db = ideasDb();
  for (const u of db.directus_users!) u.email = `${u.id}@example.test`;
  const member = (id: string) => db.hoa_members!.find((m) => m.id === id)!;
  member("mA").member_type = "owner";
  member("mB").member_type = "owner";
  member("mT").member_type = "tenant";
  member("mM").manager_permissions = { feedback: true, inquiries: true };
  db.hoa_members!.push({ id: "mX", user: "uX", organization: OTHER, status: "active", role: ROLES.hoaAdmin });
  db.hoa_member_restrictions = [];
  db.hoa_requests = [{ id: "r-1", organization: ORG, type: "maintenance", submitted_by: "uA", assigned_to: null, member: null }];
  db.hoa_announcements = [
    { id: "an-owners", organization: ORG, status: "published", target_audience: "owners" },
    { id: "an-all", organization: ORG, status: "published", target_audience: "all" },
  ];
  db.hoa_documents = [{ id: "doc-draft", organization: ORG, status: "draft" }];
  db.hoa_meetings = [{ id: "mt-all", organization: ORG, is_published: true, target_audience: "all" }];
});

const as = (who: { userId: string | null }, role?: string) => (user = who.userId ? { id: who.userId, role } : null);
const ask = (collection: string, id: string, comment?: string) => route({ query: { orgId: ORG, collection, id, comment } });
const ids = (res: any) => res.people.map((p: any) => p.id).sort();
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode);
const ACTIVE = ["uA", "uB", "uT", "uBd", "uAd", "uM", "uP"];

describe("who is offered", () => {
  it("leaves a board member without Requests access out of a request", async () => {
    as(WHO.admin);
    expect(ids(await ask("hoa_requests", "r-1"))).toEqual(["uA", "uM"]);
  });

  it.each([
    ["hoa_requests", "r-1"],
    ["hoa_announcements", "an-owners"],
    ["hoa_announcements", "an-all"],
    ["hoa_documents", "doc-draft"],
    ["hoa_meetings", "mt-all"],
    ["hoa_ideas", "i-named"],
    ["hoa_ideas", "i-hidden"],
    ["hoa_polls", "dec-draft"],
  ])("is whoever a mention would notify: %s %s, public and internal", async (target_collection, target_id) => {
    as(WHO.admin);
    const res = await ask(target_collection, target_id);
    const others = [...ACTIVE, "uPe", "uX"].filter((u) => u !== "uAd");
    const comment = { target_collection, target_id, user_created: "uAd" };
    expect(ids(res)).toEqual((await commentReaders(ORG, comment, others)).sort());
    expect([...res.notes].sort()).toEqual((await commentReaders(ORG, { ...comment, is_internal: true }, others)).sort());
  });

  it("is read in one request, names by the community's record, sorted", async () => {
    as(WHO.admin);
    db.directus_users!.find((u) => u.id === "uA")!.first_name = "Login";
    const res = await ask("hoa_requests", "r-1");
    expect(batches).toHaveLength(1);
    expect(res.people.map((p: any) => p.name)).toEqual(["Jane Ames", "Mo Mgr"]);
  });
});

describe("what it keeps to itself", () => {
  it("gives a resident their request's readers, with no emails and no word on internal notes", async () => {
    as(WHO.author);
    const res = await ask("hoa_requests", "r-1");
    expect(ids(res)).toEqual(["uAd", "uM"]);
    expect(res.notes).toBeNull();
    expect(JSON.stringify(res)).not.toContain("@example.test");
  });

  it("gives an admin emails, and a manager none", async () => {
    as(WHO.admin);
    expect((await ask("hoa_requests", "r-1")).people[0].email).toBe("uA@example.test");
    as(WHO.manager);
    expect((await ask("hoa_requests", "r-1")).people[0]).not.toHaveProperty("email");
  });

  it.each([
    ["a neighbour on someone else's request", WHO.ownerB, "hoa_requests", "r-1"],
    ["a tenant on an owners' announcement", WHO.tenant, "hoa_announcements", "an-owners"],
    ["a member on a hidden idea", WHO.tenant, "hoa_ideas", "i-hidden"],
    ["a pending member", WHO.pending, "hoa_announcements", "an-all"],
    ["another community's admin", WHO.outsider, "hoa_announcements", "an-all"],
    ["another community's record", WHO.admin, "hoa_ideas", "i-foreign"],
    ["a collection with no thread", WHO.admin, "directus_users", "uA"],
  ])("answers 404 to %s", async (_n, who, collection, id) => {
    as(who);
    expect(await status(ask(collection, id))).toBe(404);
  });

  it("needs a session and a thread", async () => {
    as(WHO.nobody);
    expect(await status(ask("hoa_requests", "r-1"))).toBe(401);
    as(WHO.admin);
    expect(await status(ask("hoa_requests", ""))).toBe(400);
  });

  it("answers the platform's App Admin, who has no membership here", async () => {
    as({ userId: "u-staff" }, APP_ADMIN);
    const res = await ask("hoa_requests", "r-1");
    expect(ids(res)).toEqual(["uA", "uAd", "uM"]);
    expect(res.notes.sort()).toEqual(["uAd", "uM"]);
  });
});

describe("editing a comment", () => {
  const stored = (extra: Record<string, unknown>) =>
    (db.hoa_comments = [{ id: "c-1", organization: ORG, status: "published", target_collection: "hoa_requests", target_id: "r-1", is_internal: false, is_hidden: false, user_created: "uA", ...extra }]);

  it("goes by the comment as stored: an internal note's readers, not the request's", async () => {
    stored({ is_internal: true, user_created: "uM" });
    as(WHO.manager);
    expect(ids(await ask("hoa_requests", "r-1", "c-1"))).toEqual(["uAd"]);
  });

  it("offers a hidden comment's author only whoever still reads it", async () => {
    stored({ target_collection: "hoa_announcements", target_id: "an-all", is_hidden: true, user_created: "uT" });
    as(WHO.tenant);
    expect(ids(await ask("hoa_announcements", "an-all", "c-1"))).toEqual(["uAd"]);
  });

  it.each([
    ["an internal note the caller may not read", { is_internal: true, user_created: "uAd" }],
    ["a comment on another record", { target_id: "r-2" }],
    ["a deleted comment", { status: "deleted" }],
    ["another community's comment", { organization: OTHER }],
  ])("answers 404 for %s", async (_n, extra) => {
    stored(extra);
    as(WHO.author);
    expect(await status(ask("hoa_requests", "r-1", "c-1"))).toBe(404);
  });
});
