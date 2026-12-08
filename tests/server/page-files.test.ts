/**
 * A page's images (docs/spec-pages.md, "Page images"): `record-page` files
 * through the asset proxy go to whoever may open a page of their community
 * that names them (`mayOpenPageFile`: the cover, or a content block's image),
 * decided by that rule alone, before the generic record-file path; a file no
 * page names, to no one. Uploads (POST /api/org/pages/:id/files) are stored
 * as record files in Records › Pages under a neutral name, resized, counted
 * toward storage; a new cover replaces the old one, whose bytes come back.
 * Against the in-memory community (__fixtures__/pages-db.ts).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FILE, FOLDER, ORG, WHO, ev, pagesDb, stubPageGlobals, type PageState } from "./__fixtures__/pages-db";
import { DIRECT_OWNERS } from "#core/server/utils/file-owner";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/pages-db")).pagesSdkMock());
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
vi.mock("#core/server/utils/decision-files", async (orig) => ({ ...(await orig<any>()), mayOpenDecisionFile: other("decision") }));
vi.mock("#core/server/utils/idea-files", () => ({ mayOpenIdeaFile: other("idea") }));
vi.mock("#core/server/utils/space-files", () => ({ mayOpenSpaceMapFile: other("spaceMap") }));
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: async (_e: unknown, file: { id: string }) => ({ streamed: file.id }) }));
const optimizeCalls: any[] = [];
vi.mock("#core/server/utils/image-optimize", () => ({
  optimizeImageBuffer: async (bytes: Buffer, type: string, filename: string, opts: unknown) => {
    optimizeCalls.push({ type, filename, opts });
    return { bytes, filename };
  },
  imageDimensions: async () => ({ width: 1600, height: 900 }),
}));

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PDF = Buffer.from("%PDF-1.7\n%test");

type Handler = (e: any) => Promise<any>;
const state: PageState = { who: WHO.admin, db: pagesDb(), storage: {}, requests: [] };
let asset: Handler, upload: Handler, patch: Handler;

beforeAll(async () => {
  stubPageGlobals(state);
  vi.stubGlobal("isDataExportArchive", async () => false);
  vi.stubGlobal("fileOwnerOrgIds", async () => new Set<string>());
  asset = (await import("#core/server/api/directus/assets/[id].get")).default as Handler;
  upload = (await import("#core/server/api/org/pages/[id]/files.post")).default as Handler;
  patch = (await import("#core/server/api/org/pages/[id].patch")).default as Handler;
});

beforeEach(() => {
  state.db = pagesDb();
  state.who = WHO.admin;
  state.storage = {};
  state.requests = [];
  asked.length = 0;
  optimizeCalls.length = 0;
});

const open = (id: string) => asset(ev({ params: { id } }));
const served = (id: string, who: string) => expect(open(id), who).resolves.toEqual({ streamed: id });
const refused = (id: string, who: string) => expect(open(id), who).rejects.toMatchObject({ statusCode: 403 });
const as = (who: keyof typeof WHO) => (state.who = WHO[who]);
const parts = (data: Buffer, use?: string, filename = "Olga's garage photo.jpg") => [
  { name: "orgId", data: Buffer.from(ORG) },
  ...(use ? [{ name: "use", data: Buffer.from(use) }] : []),
  { name: "file", filename, type: "image/jpeg", data },
];
const put = (pageId: string, use?: string, data = JPEG) => upload(ev({ params: { id: pageId }, parts: parts(data, use) }));
const page = (id: string) => state.db.hoa_pages!.find((p) => p.id === id)!;

describe("a page's image through the asset proxy", () => {
  it("a public page's cover and block image: anyone signed in, of any community", async () => {
    for (const who of ["owner", "tenant", "pending", "outsider"] as const) {
      as(who);
      await served(FILE.cover, `${who} cover`);
      await served(FILE.block, `${who} block`);
    }
  });

  it("a members' page's image: whoever may open the page, nobody else", async () => {
    for (const who of ["owner", "tenant", "plain", "board", "editor", "admin"] as const) {
      as(who);
      await served(FILE.membersImg, who);
    }
    for (const who of ["pending", "outsider"] as const) {
      as(who);
      await refused(FILE.membersImg, who);
    }
  });

  it("a draft's image: whoever edits pages only, not even the board it is for", async () => {
    as("editor");
    await served(FILE.boardImg, "editor");
    for (const who of ["board", "owner"] as const) {
      as(who);
      await refused(FILE.boardImg, who);
    }
  });

  it("an owners' page's image follows the page: an owner, not a tenant", async () => {
    page("p-owners").cover = FILE.loose;
    as("owner");
    await served(FILE.loose, "owner");
    as("tenant");
    await refused(FILE.loose, "tenant");
  });

  it("a file no page names is served to no one, an admin included", async () => {
    as("admin");
    await refused(FILE.loose, "admin, loose");
  });

  it("a page of another community naming the file gets nothing", async () => {
    // Oak's public page names Elm's upload: the file is Elm's, and Elm's page is a draft.
    page("p-foreign").status = "draft";
    page("p-about").cover = FILE.foreign;
    as("owner");
    await refused(FILE.foreign, "owner via a foreign-named file");
  });

  it("decided by its own rule alone, before the generic record-file path", async () => {
    as("owner");
    await served(FILE.membersImg, "owner");
    expect(asked).toEqual([]);
  });

  it("hoa_pages.cover resolves a file to its community", () => {
    expect(DIRECT_OWNERS).toContainEqual({ collection: "hoa_pages", field: "cover" });
  });
});

describe("POST /:id/files", () => {
  it("a block image: a record file in Records › Pages under a neutral name, resized, counted, named by no page yet", async () => {
    as("editor");
    const { file } = await put("p-garage");
    const row = state.db.directus_files!.find((f) => f.id === file.id)!;
    expect(row).toMatchObject({ description: "record-page", folder: FOLDER.pages, type: "image/jpeg", filename_download: "page-image.jpg" });
    expect(JSON.stringify(state.db.directus_files)).not.toContain("Olga");
    expect(optimizeCalls).toHaveLength(1);
    expect(file).toMatchObject({ width: 1600, height: 900 });
    expect(state.storage[ORG]).toBe(JPEG.length);
    // Served to no one until the page names it; then to whoever opens the page.
    as("owner");
    await refused(file.id, "owner before the save");
    as("editor");
    await patch(ev({ params: { id: "p-garage" }, body: { orgId: ORG, blocks: [{ id: "c", type: "content", images: [{ file: file.id }] }] } }));
    as("owner");
    await served(file.id, "owner after the save");
  });

  it("an option card's image: served only to who may open the page", async () => {
    as("editor");
    const { file } = await put("p-garage");
    const blocks = [{ id: "o", type: "option_cards", options: [{ title: "A", images: [{ file: file.id }] }] }];
    await patch(ev({ params: { id: "p-garage" }, body: { orgId: ORG, blocks } }));
    as("owner");
    await served(file.id, "owner");
    as("outsider");
    await refused(file.id, "outsider");
  });

  it("a cover: set at once; the old cover deleted and its bytes given back", async () => {
    as("editor");
    const { file, page: out } = await put("p-about", "cover");
    expect(page("p-about").cover).toBe(file.id);
    expect(out).toMatchObject({ cover: { id: file.id } });
    expect(state.db.directus_files!.some((f) => f.id === FILE.cover)).toBe(false);
    expect(state.storage[ORG]).toBe(JPEG.length - 4000);
  });

  it("refused: a PDF, too big, an unknown use, a non-editor, another community's page", async () => {
    as("editor");
    await expect(put("p-garage", "block", PDF)).rejects.toMatchObject({ statusCode: 400 });
    await expect(put("p-garage", "block", Buffer.concat([JPEG, Buffer.alloc(10 * 1024 * 1024)]))).rejects.toMatchObject({ statusCode: 413 });
    await expect(put("p-garage", "banner")).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_use" } });
    await expect(put("p-foreign", "cover")).rejects.toMatchObject({ statusCode: 404 });
    as("board");
    await expect(put("p-garage")).rejects.toMatchObject({ statusCode: 403 });
    expect(state.storage[ORG] ?? 0).toBe(0);
  });
});
