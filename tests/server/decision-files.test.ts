/**
 * A decision's files (docs/spec-decisions.md, "Rich options"): option images,
 * attachments and the cover are record files (`record-decision`, Records ›
 * Decisions), uploaded and removed only on a draft, and served through the
 * asset proxy only to whoever may see the decision: file → option or cover →
 * decision → the See rule. A file nothing names is served to no one.
 * Against the in-memory community.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, WHO, decisionsDb, ev, stubDecisionGlobals, type DecisionState } from "./__fixtures__/decisions-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/decisions-db")).sdkMock());
const asked: string[] = [];
const other = (name: string) => async () => {
  asked.push(name);
  return null;
};
vi.mock("#core/server/utils/governing-sources", () => ({ mayOpenGoverningSourceFile: other("governing") }));
vi.mock("#core/server/utils/thread-files", () => ({ mayOpenThreadFile: async () => false, opensInBrowser: () => true }));
vi.mock("#core/server/utils/lease-documents", () => ({ mayOpenLeaseDocument: other("lease") }));
vi.mock("#core/server/utils/expense-receipts", () => ({ mayOpenExpenseReceipt: other("receipt") }));
// The track's meeting viewer stays real (decision-reads names a meeting only to whoever it reaches).
vi.mock("#core/server/utils/meeting-audience", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#core/server/utils/meeting-audience")>()),
  mayOpenMeetingFile: other("meeting"),
}));
vi.mock("#core/server/utils/presentation-access", () => ({ mayOpenPresentationSlide: other("slide") }));
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: async (_e: unknown, file: { id: string }) => ({ streamed: file.id }) }));
// Images are capped and re-encoded with sharp in the app; here they pass through as they are.
vi.mock("#core/server/utils/image-optimize", () => ({
  optimizeImageBuffer: async (bytes: Buffer, _type: string, filename: string) => ({ bytes, filename }),
  imageDimensions: async () => ({ width: 640, height: 480 }),
}));

const MARK = "record-decision";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PDF = Buffer.from("%PDF-1.7\n%test");
const uuidOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const F = {
  draftImg: uuidOf(901),
  pollImg: uuidOf(902),
  pollPdf: uuidOf(903),
  ownersImg: uuidOf(904),
  ballotImg: uuidOf(905),
  foreignImg: uuidOf(906),
  cover: uuidOf(907),
  loose: uuidOf(908),
  mismatched: uuidOf(909),
};

const state: DecisionState = { who: WHO.admin, db: decisionsDb(), notified: [] };
type Handler = (e: any) => Promise<any>;
let asset: Handler;
let upload: Handler;
let remove: Handler;
let coverPost: Handler;
let coverDelete: Handler;
let getOne: Handler;

function filesDb() {
  const db = decisionsDb();
  db.hoa_poll_options!.push({ id: "foreign-oa", poll: "foreign", organization: OTHER, key: "a", sort: 1, label: "Theirs" });
  // An option whose community is not its decision's: nobody's.
  db.hoa_poll_options!.push({ id: "odd-oa", poll: "poll", organization: OTHER, key: "z", sort: 9, label: "Odd" });
  db.directus_files = Object.entries(F).map(([name, id]) => ({
    id,
    type: name.endsWith("Pdf") ? "application/pdf" : "image/jpeg",
    description: MARK,
    filename_download: `${name}.jpg`,
    filesize: 1000,
  }));
  db.hoa_poll_options_images = [
    { id: "ji1", hoa_poll_options_id: "draft-oa", directus_files_id: F.draftImg, sort: 1 },
    { id: "ji2", hoa_poll_options_id: "poll-oa", directus_files_id: F.pollImg, sort: 1 },
    { id: "ji3", hoa_poll_options_id: "owners-oa", directus_files_id: F.ownersImg, sort: 1 },
    { id: "ji4", hoa_poll_options_id: "ballot-oa", directus_files_id: F.ballotImg, sort: 1 },
    { id: "ji5", hoa_poll_options_id: "foreign-oa", directus_files_id: F.foreignImg, sort: 1 },
    { id: "ji6", hoa_poll_options_id: "odd-oa", directus_files_id: F.mismatched, sort: 1 },
  ];
  db.hoa_poll_options_attachments = [{ id: "ja1", hoa_poll_options_id: "poll-oa", directus_files_id: F.pollPdf, sort: 1 }];
  db.hoa_polls!.find((p) => p.id === "draft")!.cover_image = F.cover;
  return db;
}

beforeAll(async () => {
  await stubDecisionGlobals(state);
  vi.stubGlobal("isDataExportArchive", async () => false);
  vi.stubGlobal("fileOwnerOrgIds", async () => new Set<string>());
  asset = (await import("#core/server/api/directus/assets/[id].get")).default as Handler;
  upload = (await import("#core/server/api/org/polls/[id]/options/[optionId]/files.post")).default as Handler;
  remove = (await import("#core/server/api/org/polls/[id]/options/[optionId]/files/[fileId].delete")).default as Handler;
  coverPost = (await import("#core/server/api/org/polls/[id]/cover.post")).default as Handler;
  coverDelete = (await import("#core/server/api/org/polls/[id]/cover.delete")).default as Handler;
  getOne = (await import("#core/server/api/org/polls/[id].get")).default as Handler;
});

beforeEach(() => {
  state.db = filesDb();
  state.who = WHO.admin;
  state.storage = {};
  asked.length = 0;
});

const open = (id: string) => asset(ev({ params: { id } }));
const served = (id: string, who: string) => expect(open(id), who).resolves.toEqual({ streamed: id });
const refused = (id: string, who: string) => expect(open(id), who).rejects.toMatchObject({ statusCode: 403 });

describe("a decision's file through the asset proxy", () => {
  it("a draft's files and cover are for whoever runs decisions only", async () => {
    for (const [name, who] of Object.entries({ admin: WHO.admin, board: WHO.board, manager: WHO.manager })) {
      state.who = who;
      await served(F.draftImg, name);
      await served(F.cover, name);
    }
    for (const [name, who] of Object.entries({ ownerA: WHO.ownerA, tenant: WHO.tenant, outsider: WHO.outsider })) {
      state.who = who;
      await refused(F.draftImg, name);
      await refused(F.cover, name);
    }
  });

  it("an open poll's image and attachment go to the members its audience reaches", async () => {
    for (const [name, who] of Object.entries({ ownerA: WHO.ownerA, tenant: WHO.tenant, endedOwner: WHO.endedOwner, admin: WHO.admin })) {
      state.who = who;
      await served(F.pollImg, name);
      await served(F.pollPdf, name);
    }
    state.who = WHO.outsider;
    await refused(F.pollImg, "outsider");
    await refused(F.pollPdf, "outsider");
  });

  it("an owners-only poll's and a ballot's files are refused to a tenant", async () => {
    state.who = WHO.tenant;
    await refused(F.ownersImg, "tenant");
    await refused(F.ballotImg, "tenant");
    state.who = WHO.ownerC;
    await served(F.ownersImg, "ownerC");
    await served(F.ballotImg, "ownerC");
  });

  it("another community's decision's file is refused, even to this community's admin", async () => {
    await refused(F.foreignImg, "admin");
  });

  it("a file no option or cover names is served to no one, and one named by a mismatched option is nobody's", async () => {
    await refused(F.loose, "admin");
    await refused(F.mismatched, "admin");
  });

  it("needs a session, and asks no other record's rule", async () => {
    state.who = WHO.nobody;
    await expect(open(F.pollImg)).rejects.toMatchObject({ statusCode: 401 });
    state.who = WHO.admin;
    await served(F.pollImg, "admin");
    expect(asked).toEqual([]);
  });
});

describe("POST /api/org/polls/:id/options/:optionId/files", () => {
  const send = (id: string, optionId: string, kind: string, data: Buffer, filename = "lobby.jpg", org = ORG) =>
    upload(
      ev({
        params: { id, optionId },
        parts: [
          { name: "orgId", data: Buffer.from(org) },
          { name: "kind", data: Buffer.from(kind) },
          { name: "file", filename, type: "image/jpeg", data },
        ],
      })
    );

  it("stores an image as a decision record file in Records › Decisions, at the end of the option's list", async () => {
    const res = await send("draft", "a", "image", JPEG);
    expect(res).toMatchObject({ option: "a", kind: "image", file: { type: "image/jpeg", width: 640, height: 480, sort: 2 } });
    expect(res.file.url).toBe(`/api/directus/assets/${res.file.id}`);
    const stored = state.db.directus_files!.find((f) => f.id === res.file.id)!;
    expect(stored).toMatchObject({ description: MARK, folder: `decisions-${ORG}`, uploaded_by: WHO.admin.userId });
    expect(state.db.hoa_poll_options_images!.at(-1)).toMatchObject({ hoa_poll_options_id: "draft-oa", directus_files_id: res.file.id, sort: 2 });
    expect(state.storage![ORG]).toBe(JPEG.length);
    // Served to whoever runs decisions; a member waits for it to open.
    await served(res.file.id, "admin");
    state.who = WHO.ownerA;
    await refused(res.file.id, "ownerA");
  });

  it("stores a PDF attachment, and refuses anything else as one", async () => {
    const res = await send("draft", "draft-ob", "attachment", PDF, "quote.pdf");
    expect(res).toMatchObject({ option: "b", kind: "attachment", file: { type: "application/pdf", width: null } });
    await expect(send("draft", "b", "attachment", JPEG)).rejects.toMatchObject({ statusCode: 400 });
    await expect(send("draft", "b", "image", PDF, "x.pdf")).rejects.toMatchObject({ statusCode: 400 });
    await expect(send("draft", "b", "video", JPEG)).rejects.toMatchObject({ statusCode: 400, data: { reason: "kind" } });
  });

  it("holds an option to 6 images and 5 attachments", async () => {
    for (let i = 0; i < 5; i++) await send("draft", "b", "image", JPEG);
    await send("draft", "b", "image", JPEG);
    await expect(send("draft", "b", "image", JPEG)).rejects.toMatchObject({ statusCode: 400, data: { reason: "too_many_images" } });
    for (let i = 0; i < 5; i++) await send("draft", "b", "attachment", PDF, "q.pdf");
    await expect(send("draft", "b", "attachment", PDF, "q.pdf")).rejects.toMatchObject({ statusCode: 400, data: { reason: "too_many_attachments" } });
  });

  it("refuses an image or a PDF over 4 MB", async () => {
    const big = Buffer.concat([JPEG, Buffer.alloc(4 * 1024 * 1024)]);
    await expect(send("draft", "a", "image", big)).rejects.toMatchObject({ statusCode: 413 });
    const bigPdf = Buffer.concat([PDF, Buffer.alloc(4 * 1024 * 1024)]);
    await expect(send("draft", "draft-ob", "attachment", bigPdf, "quote.pdf")).rejects.toMatchObject({ statusCode: 413 });
  });

  it("is locked once open, 404 for an option not on the decision, and 403 for anyone who does not run decisions", async () => {
    const files = state.db.directus_files!.length;
    await expect(send("poll", "a", "image", JPEG)).rejects.toMatchObject({ statusCode: 409, data: { reason: "locked" } });
    await expect(send("draft", "zz", "image", JPEG)).rejects.toMatchObject({ statusCode: 404 });
    await expect(send("draft", "poll-oa", "image", JPEG)).rejects.toMatchObject({ statusCode: 404 });
    state.who = WHO.ownerA;
    await expect(send("draft", "a", "image", JPEG)).rejects.toMatchObject({ statusCode: 403 });
    expect(state.db.directus_files!.length).toBe(files);
  });
});

describe("DELETE /api/org/polls/:id/options/:optionId/files/:fileId", () => {
  const del = (id: string, optionId: string, fileId: string) => remove(ev({ params: { id, optionId, fileId }, query: { orgId: ORG } }));

  it("takes the file off a draft's option and deletes it, giving its bytes back", async () => {
    await expect(del("draft", "a", F.draftImg)).resolves.toEqual({ deleted: F.draftImg, option: "a", kind: "image" });
    expect(state.db.hoa_poll_options_images!.some((j) => j.directus_files_id === F.draftImg)).toBe(false);
    expect(state.db.directus_files!.some((f) => f.id === F.draftImg)).toBe(false);
    expect(state.storage![ORG]).toBe(-1000);
  });

  it("is 404 for a file not on that option, and locked once open", async () => {
    await expect(del("draft", "b", F.draftImg)).rejects.toMatchObject({ statusCode: 404 });
    await expect(del("poll", "a", F.pollImg)).rejects.toMatchObject({ statusCode: 409, data: { reason: "locked" } });
    expect(state.db.directus_files!.some((f) => f.id === F.pollImg)).toBe(true);
  });
});

describe("a draft's cover", () => {
  it("is replaced through POST /:id/cover, deleting the old file, and removed through DELETE", async () => {
    const res = await coverPost(
      ev({ params: { id: "draft" }, parts: [{ name: "orgId", data: Buffer.from(ORG) }, { name: "file", filename: "cover.jpg", data: JPEG }] })
    );
    const poll = state.db.hoa_polls!.find((p) => p.id === "draft")!;
    expect(poll.cover_image).toBe(res.cover.id);
    expect(state.db.directus_files!.some((f) => f.id === F.cover)).toBe(false);
    expect(state.db.directus_files!.find((f) => f.id === res.cover.id)).toMatchObject({ description: MARK });

    await expect(coverDelete(ev({ params: { id: "draft" }, query: { orgId: ORG } }))).resolves.toEqual({ deleted: res.cover.id });
    expect(poll.cover_image).toBeNull();
    expect(state.db.directus_files!.some((f) => f.id === res.cover.id)).toBe(false);
  });

  it("is locked once open", async () => {
    await expect(coverDelete(ev({ params: { id: "poll" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("GET /api/org/polls/:id", () => {
  it("gives each option its images and attachments in order, and the cover, through the asset proxy", async () => {
    state.db.hoa_poll_options_images!.push({ id: "ji9", hoa_poll_options_id: "poll-oa", directus_files_id: F.loose, sort: 0 });
    state.who = WHO.ownerA;
    const { decision } = await getOne(ev({ params: { id: "poll" }, query: { orgId: ORG } }));
    const a = decision.options.find((o: any) => o.key === "a");
    expect(a.images.map((f: any) => f.id)).toEqual([F.loose, F.pollImg]);
    expect(a.attachments).toEqual([
      { id: F.pollPdf, type: "application/pdf", title: null, filename: "pollPdf.jpg", width: null, height: null, tone: null, sort: 1, url: `/api/directus/assets/${F.pollPdf}` },
    ]);
    expect(decision.options.find((o: any) => o.key === "b")).toMatchObject({ images: [], attachments: [] });

    state.who = WHO.admin;
    const draft = (await getOne(ev({ params: { id: "draft" }, query: { orgId: ORG } }))).decision;
    expect(draft.cover).toMatchObject({ id: F.cover, url: `/api/directus/assets/${F.cover}` });
  });
});
