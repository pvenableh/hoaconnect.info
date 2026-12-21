/**
 * A project's internal notes for whoever works projects but is a plain member
 * to Directus: GET and POST /api/org/projects/:id/notes. Only people who work
 * projects, only this community's project, and always written internal.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ works: true, specs: [] as any[], made: [] as any[] }));
vi.mock("@directus/sdk", () => ({ readItems: (c: string, q: any) => ({ c, q }), updateItem: vi.fn() }));
vi.mock("#core/server/utils/directus-graphql", () => ({
  readItemsBatch: async (s: any) => (h.specs.push(s), { notes: [{ id: "n1" }] }),
}));
vi.mock("#core/server/utils/area-reads", () => ({ requireOrgId: (v: any) => v }));
vi.mock("#core/server/utils/area-requests", () => ({
  NOTE_FIELDS: ["id"],
  internalNotesSpec: (org: string, id: string, collection: string) => ({ org, id, collection }),
}));
vi.mock("#core/server/utils/member-restrictions", () => ({ requireCanPost: async () => {} }));
vi.mock("#core/server/utils/create-as", () => ({
  createAs: async (c: string, row: any, by: string) => (h.made.push({ c, row, by }), { id: "new" }),
}));

const fail = (statusCode: number) => Object.assign(new Error("no"), { statusCode });
let get: any;
let post: any;
beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (f: any) => f);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("getQuery", (e: any) => e.query);
  vi.stubGlobal("readBody", async (e: any) => e.body);
  vi.stubGlobal("getRouterParam", (e: any, k: string) => e.params[k]);
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "terry" } }));
  // A reply's parent: none is on this project.
  vi.stubGlobal("getTypedDirectus", () => ({ request: async () => [] }));
  vi.stubGlobal("requireProjectNotes", async (_e: any, org: string, id: string) => {
    if (org !== "org" || id !== "p1") throw fail(404);
    if (!h.works) throw fail(403);
  });
  get = (await import("../../core/server/api/org/projects/[id]/notes.get")).default;
  post = (await import("../../core/server/api/org/projects/[id]/notes.post")).default;
});
beforeEach(() => Object.assign(h, { works: true, specs: [], made: [] }));

const ev = (id: string, body?: any) => ({ params: { id }, query: { orgId: "org" }, body: body && { orgId: "org", ...body } });

describe("a project's internal notes", () => {
  it("are read for the project, behind the gate", async () => {
    expect(await get(ev("p1"))).toEqual({ notes: [{ id: "n1" }] });
    expect(h.specs[0].notes).toEqual({ org: "org", id: "p1", collection: "hoa_projects" });
    await expect(get(ev("other"))).rejects.toMatchObject({ statusCode: 404 });
    h.works = false;
    await expect(get(ev("p1"))).rejects.toMatchObject({ statusCode: 403 });
    expect(h.specs).toHaveLength(1);
  });

  it("are written internal, as the person posting", async () => {
    await post(ev("p1", { body: "<p>Hold the invoice</p>" }));
    expect(h.made[0]).toMatchObject({
      c: "hoa_comments",
      by: "terry",
      row: { target_collection: "hoa_projects", target_id: "p1", organization: "org", is_internal: true },
    });
  });

  it("refuses an empty note, a reply to another record's comment, and anyone who does not work projects", async () => {
    await expect(post(ev("p1", { body: "<p></p>" }))).rejects.toMatchObject({ statusCode: 400 });
    await expect(post(ev("p1", { body: "<p>x</p>", parentComment: "c9" }))).rejects.toMatchObject({ statusCode: 400 });
    h.works = false;
    await expect(post(ev("p1", { body: "<p>x</p>" }))).rejects.toMatchObject({ statusCode: 403 });
    expect(h.made).toHaveLength(0);
  });
});
