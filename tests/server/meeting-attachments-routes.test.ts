/**
 * A meeting's attachments, uploaded in the admin editor:
 *
 *   POST   /api/org/meetings/:id/attachments            store + link one file
 *   DELETE /api/org/meetings/:id/attachments/:fileId    detach, and delete the meeting's own file
 *   DELETE /api/org/meetings/:id                         deletes its own files with it
 *
 * The file is stored in Records › Meetings marked `record-meeting`, so the
 * asset proxy serves it only to whoever the meeting reaches. Run against the
 * in-memory Directus.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ev, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { M, ORG, WHO, areaGate, presentationsDb } from "./__fixtures__/presentations-db";
import { MAX_MEETING_ATTACHMENTS } from "#core/shared/meetings/files";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
// Images are capped and re-encoded with sharp in the app; here they pass through as they are.
vi.mock("#core/server/utils/image-optimize", () => ({
  optimizeImageBuffer: async (bytes: Buffer, _type: string, filename: string) => ({ bytes, filename }),
  imageDimensions: async () => ({ width: 640, height: 480 }),
}));

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const PDF = Buffer.from("%PDF-1.7\n%test");
const GIF = Buffer.from("GIF89a....");
const LIBRARY_DOC = uuid(3901);

const state: { who: Who; db: Db } = { who: WHO.admin, db: presentationsDb() };
const usage: number[] = [];
let post: (e: any) => Promise<any>;
let del: (e: any) => Promise<any>;
let delMeeting: (e: any) => Promise<any>;

const attach = (meetingId: string, file: { name: string; data: Buffer; type: string } | null, orgId = ORG) =>
  post({
    ...ev({ params: { id: meetingId } }),
    __multipart: [
      { name: "orgId", data: Buffer.from(orgId) },
      ...(file ? [{ name: "file", filename: file.name, type: file.type, data: file.data }] : []),
    ],
  });
const detach = (meetingId: string, fileId: string, orgId = ORG) => del(ev({ params: { id: meetingId, fileId }, query: { orgId } }));
const image = { name: "site-plan.png", data: PNG, type: "image/png" };
const pdf = { name: "budget.pdf", data: PDF, type: "application/pdf" };
const links = (meetingId: string) => (state.db.hoa_meetings_files ?? []).filter((l) => l.hoa_meetings_id === meetingId);
const file = (id: string) => (state.db.directus_files ?? []).find((f) => f.id === id);

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireAreaWork", areaGate(state));
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__multipart);
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async (_org: string, bytes: number) => void usage.push(bytes));
  vi.stubGlobal("withdrawItemNotifications", async () => undefined);
  post = (await import("#core/server/api/org/meetings/[id]/attachments.post")).default as any;
  del = (await import("#core/server/api/org/meetings/[id]/attachments/[fileId].delete")).default as any;
  delMeeting = (await import("#core/server/api/org/meetings/[id].delete")).default as any;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

beforeEach(() => {
  state.db = presentationsDb();
  state.db.hoa_meetings_files = [];
  state.db.directus_files = [...(state.db.directus_files ?? []), { id: LIBRARY_DOC, type: "application/pdf", description: null, folder: `documents-${ORG}`, filesize: 50 }];
  state.who = WHO.admin;
  usage.length = 0;
});

describe("POST /api/org/meetings/:id/attachments", () => {
  it("stores an image or a PDF marked record-meeting in Records › Meetings, as the sender's, and links it", async () => {
    for (const [who, f] of [[WHO.admin, image], [WHO.manager, pdf], [WHO.helper, image]] as const) {
      state.who = who;
      const { attachment } = await attach(M.upcoming, f);
      expect(attachment).toMatchObject({ id: expect.any(String), linkId: expect.any(String), filename: f.name, isImage: f === image });
      expect(attachment.url).toBe(`/api/directus/assets/${attachment.id}`);
      expect(file(attachment.id)).toMatchObject({ description: "record-meeting", folder: `meetings-${ORG}`, uploaded_by: who.userId, type: f.type });
      expect(links(M.upcoming).some((l) => l.directus_files_id === attachment.id)).toBe(true);
    }
    expect(usage).toEqual([PNG.length, PDF.length, PNG.length]);
  });

  it("refuses anyone who does not work meetings, another community's meeting, and a missing one, storing nothing", async () => {
    const before = state.db.directus_files!.length;
    for (const who of [WHO.member, WHO.board, WHO.plainManager, WHO.outsider]) {
      state.who = who;
      await expect(attach(M.upcoming, image), JSON.stringify(who)).rejects.toMatchObject({ statusCode: 403 });
    }
    state.who = WHO.admin;
    await expect(attach(M.theirs, image)).rejects.toMatchObject({ statusCode: 404 });
    await expect(attach(uuid(3999), image)).rejects.toMatchObject({ statusCode: 404 });
    expect(state.db.directus_files!.length).toBe(before);
    expect(state.db.hoa_meetings_files).toEqual([]);
  });

  it("refuses a missing file and a kind it does not take", async () => {
    await expect(attach(M.upcoming, null)).rejects.toMatchObject({ statusCode: 400, message: "Attach a file." });
    await expect(attach(M.upcoming, { name: "x.gif", data: GIF, type: "image/gif" })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("refuses a PDF or an image over 4 MB (one Vercel request carries 4.5 MB)", async () => {
    const over = Buffer.alloc(4 * 1024 * 1024);
    await expect(attach(M.upcoming, { name: "packet.pdf", data: Buffer.concat([PDF, over]), type: "application/pdf" })).rejects.toMatchObject({ statusCode: 413, message: "That PDF is over 4 MB. Save a smaller copy and try again." });
    await expect(attach(M.upcoming, { name: "photo.png", data: Buffer.concat([PNG, over]), type: "image/png" })).rejects.toMatchObject({ statusCode: 413, message: "That image is over 4 MB. Save a smaller copy and try again." });
  });

  it("holds at most MAX_MEETING_ATTACHMENTS", async () => {
    state.db.hoa_meetings_files = Array.from({ length: MAX_MEETING_ATTACHMENTS }, (_, i) => ({ id: i + 1, hoa_meetings_id: M.upcoming, directus_files_id: uuid(3800 + i) }));
    await expect(attach(M.upcoming, image)).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("DELETE /api/org/meetings/:id/attachments/:fileId", () => {
  it("detaches the meeting's own file and deletes it, giving its bytes back", async () => {
    const { attachment } = await attach(M.upcoming, image);
    usage.length = 0;
    await expect(detach(M.upcoming, attachment.id)).resolves.toEqual({ detached: attachment.id, deleted: true });
    expect(links(M.upcoming)).toEqual([]);
    expect(file(attachment.id)).toBeUndefined();
    expect(usage).toEqual([-PNG.length]);
  });

  it("only detaches a library document, and keeps a file another meeting still has", async () => {
    const { attachment } = await attach(M.upcoming, pdf);
    state.db.hoa_meetings_files!.push(
      { id: 901, hoa_meetings_id: M.upcoming, directus_files_id: LIBRARY_DOC },
      { id: 902, hoa_meetings_id: M.started, directus_files_id: attachment.id }
    );
    await expect(detach(M.upcoming, LIBRARY_DOC)).resolves.toMatchObject({ deleted: false });
    expect(file(LIBRARY_DOC)).toBeDefined();
    await expect(detach(M.upcoming, attachment.id)).resolves.toMatchObject({ deleted: false });
    expect(file(attachment.id)).toBeDefined();
  });

  it("refuses a non-worker, another community's meeting and a file the meeting does not have", async () => {
    const { attachment } = await attach(M.upcoming, image);
    state.who = WHO.member;
    await expect(detach(M.upcoming, attachment.id)).rejects.toMatchObject({ statusCode: 403 });
    state.who = WHO.admin;
    await expect(detach(M.theirs, attachment.id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(detach(M.started, attachment.id)).rejects.toMatchObject({ statusCode: 404 });
    expect(file(attachment.id)).toBeDefined();
  });
});

describe("DELETE /api/org/meetings/:id", () => {
  it("deletes the meeting's own files with it, and leaves an attached library document", async () => {
    const { attachment } = await attach(M.upcoming, image);
    state.db.hoa_meetings_files!.push({ id: 903, hoa_meetings_id: M.upcoming, directus_files_id: LIBRARY_DOC });
    // Directus cascades the links with the meeting; the fake does not, so the test does.
    const handler = delMeeting;
    const cascade = async () => {
      const res = await handler(ev({ params: { id: M.upcoming }, query: { orgId: ORG } }));
      return res;
    };
    const realLinks = state.db.hoa_meetings_files!;
    // Drop the links once the meeting row is gone (as on delete cascade does), before the files are judged.
    Object.defineProperty(state.db, "hoa_meetings_files", {
      configurable: true,
      enumerable: true,
      get: () => (state.db.hoa_meetings!.some((m) => m.id === M.upcoming) ? realLinks : realLinks.filter((l) => l.hoa_meetings_id !== M.upcoming)),
      set: () => undefined,
    });
    await expect(cascade()).resolves.toEqual({ deleted: M.upcoming });
    expect(file(attachment.id)).toBeUndefined();
    expect(file(LIBRARY_DOC)).toBeDefined();
  });
});
