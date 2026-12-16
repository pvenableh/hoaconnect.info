/**
 * A project's files: POST and DELETE /api/org/projects/:id/files, and who may
 * open one through the asset proxy's rule. Stored in Records › Projects marked
 * `record-project`, so neither the public rule nor plain membership opens one.
 * Run against the in-memory Directus.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { MAX_PROJECT_FILES } from "#core/shared/projects/files";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/image-optimize", () => ({
  optimizeImageBuffer: async (bytes: Buffer, _t: string, filename: string) => ({ bytes, filename }),
}));
const access = { elevated: true, member: true };
vi.mock("#core/server/utils/project-access", () => ({
  getProjectAccess: async () => {
    if (!access.member) throw Object.assign(new Error("no"), { statusCode: 403 });
    return { elevated: access.elevated };
  },
}));

const P = { ours: uuid(5001), theirs: uuid(5002) };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const PDF = Buffer.from("%PDF-1.7\n%test");
const LIBRARY = uuid(5101);

const state: { who: Who; db: Db } = { who: PERSONAS.admin as Who, db: seed() };
const usage: number[] = [];
let mayWrite = true;
let post: (e: any) => Promise<any>;
let del: (e: any) => Promise<any>;
let mayOpen: (e: any, id: string) => Promise<boolean | null>;

const add = (project: string, name: string | null, data = PDF) =>
  post({
    ...ev({ params: { id: project } }),
    __multipart: [{ name: "orgId", data: Buffer.from(ORG) }, ...(name ? [{ name: "file", filename: name, data }] : [])],
  });
const remove = (project: string, fileId: string) => del(ev({ params: { id: project, fileId }, query: { orgId: ORG } }));
const file = (id: string) => state.db.directus_files!.find((f) => f.id === id);

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__multipart);
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async (_o: string, n: number) => void usage.push(n));
  vi.stubGlobal("ensureOrgStorage", async (o: string) => ({ rootId: `root-${o}`, map: { "records/projects": `projects-${o}` } }));
  vi.stubGlobal("getProjectMeta", async (id: string) => ({ id, organization: id === P.ours ? ORG : OTHER, team: null }));
  vi.stubGlobal("requireProjectsWrite", async () => {
    if (!mayWrite) throw Object.assign(new Error("no"), { statusCode: 403 });
    return { userId: state.who.userId };
  });
  post = (await import("#core/server/api/org/projects/[id]/files.post")).default as any;
  del = (await import("#core/server/api/org/projects/[id]/files/[fileId].delete")).default as any;
  mayOpen = (await import("#core/server/utils/project-files")).mayOpenProjectFile as any;
});

beforeEach(() => {
  state.db = seed();
  state.db.hoa_projects = [{ id: P.ours, organization: ORG }, { id: P.theirs, organization: OTHER }];
  state.db.hoa_projects_files = [];
  state.db.hoa_project_events_files = [];
  state.db.directus_files = [...(state.db.directus_files ?? []), { id: LIBRARY, type: "application/pdf", description: null, filesize: 50 }];
  usage.length = 0;
  mayWrite = true;
  Object.assign(access, { elevated: true, member: true });
});

describe("adding a project file", () => {
  it("stores a PDF or a photo as a project record file, as the sender's, and links it", async () => {
    for (const [name, data] of [["bid.pdf", PDF], ["roof.png", PNG]] as const) {
      const res = await add(P.ours, name, data);
      expect(res.file).toMatchObject({ filename: name, filesize: data.length, isImage: name === "roof.png" });
      expect(file(res.file.id)).toMatchObject({ description: "record-project", folder: `projects-${ORG}`, uploaded_by: state.who.userId });
      expect(state.db.hoa_projects_files!.some((l) => l.hoa_projects_id === P.ours && l.directus_files_id === res.file.id)).toBe(true);
    }
    expect(usage).toEqual([PDF.length, PNG.length]);
  });

  it("refuses a caller who may not edit the project, another community's project, no file, a wrong kind, a big file and a full project", async () => {
    const before = state.db.directus_files!.length;
    mayWrite = false;
    await expect(add(P.ours, "bid.pdf")).rejects.toMatchObject({ statusCode: 403 });
    mayWrite = true;
    await expect(add(P.theirs, "bid.pdf")).rejects.toMatchObject({ statusCode: 404 });
    await expect(add(P.ours, null)).rejects.toMatchObject({ statusCode: 400 });
    await expect(add(P.ours, "bid.pdf", Buffer.from("not a pdf at all"))).rejects.toMatchObject({ statusCode: 400 });
    await expect(add(P.ours, "bid.pdf", Buffer.concat([PDF, Buffer.alloc(4 * 1024 * 1024)]))).rejects.toMatchObject({ statusCode: 413 });
    state.db.hoa_projects_files = Array.from({ length: MAX_PROJECT_FILES }, (_, i) => ({ id: i + 1, hoa_projects_id: P.ours, directus_files_id: uuid(5200 + i) }));
    await expect(add(P.ours, "bid.pdf")).rejects.toMatchObject({ statusCode: 409 });
    expect(state.db.directus_files!.length).toBe(before);
  });
});

describe("removing a project file", () => {
  it("deletes the project's own file and gives its bytes back", async () => {
    const { file: f } = await add(P.ours, "bid.pdf");
    usage.length = 0;
    await expect(remove(P.ours, f.id)).resolves.toEqual({ detached: f.id, deleted: true });
    expect(file(f.id)).toBeUndefined();
    expect(usage).toEqual([-PDF.length]);
  });

  it("only detaches a file that isn't the project's own, and 404s one it doesn't have", async () => {
    state.db.hoa_projects_files!.push({ id: 1, hoa_projects_id: P.ours, directus_files_id: LIBRARY });
    await expect(remove(P.ours, LIBRARY)).resolves.toMatchObject({ deleted: false });
    expect(file(LIBRARY)).toBeDefined();
    await expect(remove(P.ours, LIBRARY)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("opening a project file", () => {
  it("is for whoever works on projects: not a resident, an outsider, or anyone when no project names it", async () => {
    const id = uuid(5300);
    expect(await mayOpen(ev({}), id)).toBeNull();
    state.db.hoa_projects_files!.push({ id: 1, hoa_projects_id: { id: P.ours, organization: ORG }, directus_files_id: id });
    expect(await mayOpen(ev({}), id)).toBe(true);
    access.elevated = false;
    expect(await mayOpen(ev({}), id)).toBe(false);
    access.member = false;
    expect(await mayOpen(ev({}), id)).toBe(false);
  });
});
