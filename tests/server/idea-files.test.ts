/**
 * An idea's photos (docs/spec-ideas.md, "Images are record files"): stored
 * as record files (`record-idea`, Records › Ideas) under a neutral name,
 * counted toward the community's storage and given back when removed, at
 * most 4, 4 MB each, JPEG, PNG or WebP; changed by the author while the
 * window is open or by whoever runs ideas. Served through the asset proxy
 * only to whoever may see the idea: a hidden idea's photos to its author and
 * whoever runs ideas; a file no idea names to no one.
 * Against the in-memory community.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FILE, ORG, WHO, ev, ideasDb, stubIdeaGlobals, type IdeaState } from "./__fixtures__/ideas-db";
import { JUNCTION_OWNERS } from "#core/server/utils/file-owner";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());
vi.mock("#core/server/utils/member-restrictions", () => ({ requireCanPost: async () => ({ status: "active", restricted: false }) }));
const asked: string[] = [];
const other = (name: string) => async () => {
  asked.push(name);
  return null;
};
vi.mock("#core/server/utils/governing-sources", () => ({ mayOpenGoverningSourceFile: other("governing") }));
vi.mock("#core/server/utils/lease-documents", () => ({ mayOpenLeaseDocument: other("lease") }));
vi.mock("#core/server/utils/expense-receipts", () => ({ mayOpenExpenseReceipt: other("receipt") }));
vi.mock("#core/server/utils/meeting-audience", () => ({ mayOpenMeetingFile: other("meeting"), MEETING_COMMENT_FIELDS: ["id"] }));
vi.mock("#core/server/utils/presentation-access", () => ({ mayOpenPresentationSlide: other("slide") }));
vi.mock("#core/server/utils/decision-files", () => ({ mayOpenDecisionFile: other("decision") }));
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: async (_e: unknown, file: { id: string }) => ({ streamed: file.id }) }));
// Images are capped and re-encoded with sharp in the app; here they pass through as they are.
vi.mock("#core/server/utils/image-optimize", () => ({
  optimizeImageBuffer: async (bytes: Buffer, _type: string, filename: string) => ({ bytes, filename }),
  imageDimensions: async () => ({ width: 640, height: 480 }),
}));

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PDF = Buffer.from("%PDF-1.7\n%test");

type Handler = (e: any) => Promise<any>;
const state: IdeaState = { who: WHO.admin, db: ideasDb(), storage: {}, requests: [] };
let asset: Handler, upload: Handler, remove: Handler;

beforeAll(async () => {
  stubIdeaGlobals(state);
  vi.stubGlobal("isDataExportArchive", async () => false);
  vi.stubGlobal("fileOwnerOrgIds", async () => new Set<string>());
  asset = (await import("#core/server/api/directus/assets/[id].get")).default as Handler;
  upload = (await import("#core/server/api/org/ideas/[id]/images.post")).default as Handler;
  remove = (await import("#core/server/api/org/ideas/[id]/images/[fileId].delete")).default as Handler;
});

beforeEach(() => {
  state.db = ideasDb();
  state.who = WHO.admin;
  state.storage = {};
  state.requests = [];
  asked.length = 0;
});

const open = (id: string) => asset(ev({ params: { id } }));
const served = (id: string, who: string) => expect(open(id), who).resolves.toEqual({ streamed: id });
const refused = (id: string, who: string) => expect(open(id), who).rejects.toMatchObject({ statusCode: 403 });
const part = (data: Buffer, filename = "IMG_Jane_Ames_kitchen.jpg") => [
  { name: "orgId", data: Buffer.from(ORG) },
  { name: "file", filename, type: "image/jpeg", data },
];
const put = (id: string, data = JPEG, filename?: string) => upload(ev({ params: { id }, parts: part(data, filename) }));
const junction = (id: string) => state.db.hoa_ideas_images!.filter((j) => j.hoa_ideas_id === id);

describe("an idea's photo through the asset proxy", () => {
  it("a visible idea's photo goes to every active member and whoever runs ideas", async () => {
    for (const [name, who] of Object.entries({ author: WHO.author, ownerB: WHO.ownerB, tenant: WHO.tenant, board: WHO.board, manager: WHO.manager, admin: WHO.admin })) {
      state.who = who;
      await served(FILE.namedImg, name);
      await served(FILE.anonImg, name);
    }
  });

  it("a hidden idea's photo: its author and whoever runs ideas only", async () => {
    for (const [name, who] of Object.entries({ ownerB: WHO.ownerB, board: WHO.board, manager: WHO.manager, admin: WHO.admin })) {
      state.who = who;
      await served(FILE.hiddenImg, name);
    }
    for (const [name, who] of Object.entries({ author: WHO.author, tenant: WHO.tenant, projects: WHO.projects })) {
      state.who = who;
      await refused(FILE.hiddenImg, name);
    }
  });

  it("refused to a pending member and an outsider", async () => {
    for (const [name, who] of Object.entries({ pending: WHO.pending, outsider: WHO.outsider })) {
      state.who = who;
      await refused(FILE.namedImg, name);
    }
  });

  it("another community's idea's photo is refused, even to this community's admin", async () => {
    await refused(FILE.foreignImg, "admin");
  });

  it("a marked file no idea names is served to no one, and no other rule is asked", async () => {
    await refused(FILE.loose, "admin");
    expect(asked).toEqual([]);
  });

  it("hoa_ideas_images is a file owner, resolving to the idea's community", () => {
    expect(JUNCTION_OWNERS).toContainEqual({ collection: "hoa_ideas_images", parentField: "hoa_ideas_id" });
  });
});

describe("POST /:id/images", () => {
  it("the author in the window adds a photo: a record file under a neutral name, counted, at the end", async () => {
    state.who = WHO.author;
    const res = await put("i-named");
    expect(res.image).toMatchObject({ type: "image/jpeg", width: 640, height: 480, sort: 2 });
    const file = state.db.directus_files!.find((f) => f.id === res.image.id)!;
    expect(file).toMatchObject({ description: "record-idea", folder: `ideas-${ORG}`, filename_download: "idea-photo.jpg" });
    expect(JSON.stringify(file)).not.toMatch(/Jane|Ames/);
    expect(junction("i-named").map((j) => [j.directus_files_id, j.sort])).toEqual([[FILE.namedImg, 1], [res.image.id, 2]]);
    expect(state.storage[ORG]).toBe(JPEG.length);
    // And the new photo is served to a member.
    state.who = WHO.tenant;
    await served(res.image.id, "tenant");
  });

  it("at most four photos", async () => {
    state.who = WHO.author;
    for (let i = 0; i < 3; i++) await put("i-named");
    await expect(put("i-named")).rejects.toMatchObject({ statusCode: 400, data: { reason: "too_many_images" } });
    expect(junction("i-named")).toHaveLength(4);
  });

  it("refuses a PDF and a photo over 4 MB", async () => {
    state.who = WHO.author;
    await expect(put("i-named", PDF, "a.pdf")).rejects.toMatchObject({ statusCode: 400 });
    const big = Buffer.concat([JPEG, Buffer.alloc(4 * 1024 * 1024)]);
    await expect(put("i-named", big)).rejects.toMatchObject({ statusCode: 413 });
    expect(junction("i-named")).toHaveLength(1);
    expect(state.storage[ORG] ?? 0).toBe(0);
  });

  it("refused to the author once the window closes, and to another member; a runner may", async () => {
    state.who = WHO.author;
    await expect(put("i-anon")).rejects.toMatchObject({ statusCode: 403 });
    state.who = WHO.tenant;
    await expect(put("i-named")).rejects.toMatchObject({ statusCode: 403 });
    state.who = WHO.manager;
    await expect(put("i-anon")).resolves.toBeTruthy();
  });

  it("another community's idea is a 404", async () => {
    await expect(put("i-foreign")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("a failed link removes the stored file and gives its bytes back", async () => {
    state.who = WHO.author;
    const before = state.db.directus_files!.length;
    state.failCreate = "hoa_ideas_images";
    await expect(put("i-named")).rejects.toThrow();
    expect(state.db.directus_files!.length).toBe(before);
    expect(state.storage[ORG]).toBe(0);
  });
});

describe("DELETE /:id/images/:fileId", () => {
  it("takes the photo off and deletes the file, giving its bytes back", async () => {
    state.who = WHO.author;
    expect(await remove(ev({ params: { id: "i-named", fileId: FILE.namedImg }, query: { orgId: ORG } }))).toEqual({ deleted: FILE.namedImg });
    expect(junction("i-named")).toEqual([]);
    expect(state.db.directus_files!.some((f) => f.id === FILE.namedImg)).toBe(false);
    expect(state.storage[ORG]).toBe(-1000);
  });

  it("404 for a photo of another idea; 403 once the window closes; a runner may", async () => {
    state.who = WHO.author;
    await expect(remove(ev({ params: { id: "i-named", fileId: FILE.anonImg }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 404 });
    await expect(remove(ev({ params: { id: "i-anon", fileId: FILE.anonImg }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
    state.who = WHO.board;
    await expect(remove(ev({ params: { id: "i-anon", fileId: FILE.anonImg }, query: { orgId: ORG } }))).resolves.toEqual({ deleted: FILE.anonImg });
  });
});
