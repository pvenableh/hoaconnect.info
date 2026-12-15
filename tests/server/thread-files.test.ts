/**
 * A comment's or channel message's attachment opens for whoever may read it,
 * and for no one else. The attachments list is written from the browser, so a
 * file opens only when the person who uploaded it is the one who attached it.
 * The asset route, the thread rule and the access rules are the real ones.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, RELATIONS, ROLES, ideasDb, readSpec, type Db } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ collection, query }),
  readFile: (id: string) => ({ file: id }),
  readFiles: () => ({ files: true }),
}));
const no = vi.hoisted(() => async () => null);
vi.mock("#core/server/utils/governing-sources", () => ({ mayOpenGoverningSourceFile: no }));
vi.mock("#core/server/utils/lease-documents", () => ({ mayOpenLeaseDocument: no }));
vi.mock("#core/server/utils/expense-receipts", () => ({ mayOpenExpenseReceipt: no }));
vi.mock("#core/server/utils/email-file-access", () => ({ mayOpenEmailAttachment: no, mayOpenLinkedEmailFile: no }));
vi.mock("#core/server/utils/email-attachment-files", () => ({ emailAttachmentOrgId: no }));
vi.mock("#core/server/utils/meeting-audience", async (real) => ({ ...(await real<object>()), mayOpenMeetingFile: no }));
vi.mock("#core/server/utils/asset-stream", () => ({
  streamDirectusFile: async (_e: unknown, _f: unknown, opts: { attachment?: boolean } = {}) => (opts.attachment ? "download" : "inline"),
}));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

RELATIONS.hoa_requests = { member: "hoa_members" };
RELATIONS.hoa_member_restrictions = { member: "hoa_members" };
RELATIONS.hoa_channel_members = { channel: "hoa_channels" };

const { adminFrom, activeBoardMemberFrom, accessRoles } = await import("#core/server/utils/access-snapshot");
const route = (await import("#core/server/api/directus/assets/[id].get")).default as unknown as (e: any) => Promise<string>;

const OPEN = "00000000-0000-4000-8000-00000000c001";
const PRIVATE = "00000000-0000-4000-8000-00000000c002";
const { attachmentDetails } = await import("#core/server/utils/thread-files");
const FILE = "00000000-0000-4000-8000-00000000f001";
let db: Db;
let file: any;
let query: Record<string, string>;
let broken: string | null;

beforeEach(() => {
  db = ideasDb();
  file = { id: FILE, type: "application/pdf", description: null, uploaded_by: "uA" };
  query = {};
  broken = null;
  db.hoa_member_restrictions = [];
  // The channel rule reads a seat's terms nested under the member.
  db.hoa_members!.find((m) => m.id === "mBd")!.board_member_terms = db.hoa_board_members;
  db.hoa_members!.push(
    { id: "mGone", user: "uGone", organization: ORG, status: "inactive", role: ROLES.member },
    { id: "mX", user: "uX", organization: OTHER, status: "active", role: ROLES.hoaAdmin }
  );
  db.hoa_requests = [{ id: "r-1", organization: ORG, type: "maintenance", submitted_by: "uA", assigned_to: null, member: null }];
  db.hoa_documents = [{ id: "doc-1", organization: ORG, status: "published" }];
  db.hoa_channels = [
    { id: OPEN, organization: ORG, status: "published", is_private: false },
    { id: PRIVATE, organization: ORG, status: "published", is_private: true },
  ];
  db.hoa_channel_members = [OPEN, PRIVATE].flatMap((channel) => ["uA", "uB"].map((user) => ({ id: `${channel}-${user}`, channel, user })));
  db.hoa_channel_messages = [];

  const answer = (spec: any) => {
    if (broken === spec.collection) throw new Error("unreadable");
    return readSpec(db, spec);
  };
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleHoaAdmin: ROLES.hoaAdmin, directusRolePropertyManager: ROLES.propertyManager } }));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (cmd: any) => (cmd.file ? file : cmd.files ? [file] : answer({ collection: cmd.collection, ...cmd.query })),
  }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, answer(s)])));
  vi.stubGlobal("getRouterParam", () => FILE);
  vi.stubGlobal("getQuery", () => query);
  vi.stubGlobal("requireUserSession", async (e: any) => ({ user: { id: e.user, app: e.app } }));
  vi.stubGlobal("isAppAdminSession", (s: any) => s.user.app === true);
  vi.stubGlobal("adminFrom", adminFrom);
  vi.stubGlobal("activeBoardMemberFrom", activeBoardMemberFrom);
  vi.stubGlobal("accessRoles", accessRoles);
  vi.stubGlobal("isDataExportArchive", async () => false);
  vi.stubGlobal("fileOwnerOrgIds", async () => new Set());
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const comment = (target: [string, string], over: Record<string, unknown> = {}) =>
  db.hoa_comments!.push({
    id: "c-1", organization: ORG, status: "published", target_collection: target[0], target_id: target[1],
    attachments: [FILE], is_internal: false, is_hidden: false, user_created: "uA", ...over,
  });
const message = (channel: string, over: Record<string, unknown> = {}) =>
  db.hoa_channel_messages!.push({ id: "m-1", status: "published", channel, attachments: [FILE], user_created: "uA", ...over });

const EVERYONE = ["uA", "uB", "uT", "uBd", "uAd", "uPe", "uGone", "uX"];
const open = (user: string, app = false) => route({ user, app }).catch((e) => e.statusCode);
/** Who gets the file; anyone else must get exactly a 403. */
async function openers() {
  const got: string[] = [];
  for (const user of EVERYONE) {
    const answer = await open(user);
    if (typeof answer === "string") got.push(user);
    else expect(answer).toBe(403);
  }
  return got;
}

const REQUEST: [string, string] = ["hoa_requests", "r-1"];
const DOCUMENT: [string, string] = ["hoa_documents", "doc-1"];

describe("a comment's attachment", () => {
  it("opens for every active member who may read the thread", async () => {
    comment(DOCUMENT);
    expect(await openers()).toEqual(["uA", "uB", "uT", "uBd", "uAd"]);
  });

  it("on a private request, only for its people and staff", async () => {
    comment(REQUEST);
    const who = await openers();
    expect(who).toEqual(expect.arrayContaining(["uA", "uAd"]));
    expect(who).not.toEqual(expect.arrayContaining(["uB"]));
    expect(who).not.toContain("uT");
  });

  it("on an internal note, for staff alone", async () => {
    file.uploaded_by = "uAd";
    comment(REQUEST, { is_internal: true, user_created: "uAd" });
    const who = await openers();
    expect(who).toContain("uAd");
    expect(who).not.toContain("uA");
  });

  it("is refused once the comment is deleted, or drops the file", async () => {
    comment(DOCUMENT, { status: "deleted" });
    expect(await openers()).toEqual([]);
    db.hoa_comments = [];
    comment(DOCUMENT, { attachments: null });
    expect(await openers()).toEqual([]);
  });

  it("naming a file someone else uploaded opens it for no one", async () => {
    file.uploaded_by = "uAd";
    comment(DOCUMENT, { user_created: "uB" });
    expect(await openers()).toEqual([]);
    file.uploaded_by = null;
    expect(await openers()).toEqual([]);
  });

  it("never opens a record's marked file", async () => {
    file.description = "record-expense-receipt";
    comment(DOCUMENT);
    expect(await openers()).toEqual([]);
  });

  it("opens for a platform admin, who is no member", async () => {
    comment(REQUEST);
    expect(await open("u-platform", true)).toBe("inline");
  });
});

describe("a channel message's attachment", () => {
  it("in a private channel, opens for its members alone", async () => {
    message(PRIVATE);
    expect(await openers()).toEqual(["uA", "uB"]);
    expect(await open("u-platform", true)).toBe(403);
  });

  it("in an open channel, also for the community's admin and board", async () => {
    message(OPEN);
    expect(await openers()).toEqual(["uA", "uB", "uBd", "uAd"]);
  });

  it("is refused once the message is removed, or when someone else uploaded the file", async () => {
    message(OPEN, { status: "deleted" });
    message(OPEN, { user_created: "uB" });
    expect(await openers()).toEqual([]);
  });
});

describe("what a channel shows of it", () => {
  const details = (user: string) => attachmentDetails({ user } as any, [FILE]);
  const bare = [{ id: FILE, title: null, filename_download: null, type: null, filesize: null }];
  beforeEach(() => Object.assign(file, { title: "Bids", filename_download: "bids.pdf", filesize: "1200" }));

  it("its name, type and size, to whoever may read the message", async () => {
    message(PRIVATE);
    expect(await details("uB")).toEqual([{ id: FILE, title: "Bids", filename_download: "bids.pdf", type: "application/pdf", filesize: 1200 }]);
    expect(await details("uT")).toEqual(bare);
    expect(await details("uAd")).toEqual(bare);
  });

  it("to its uploader before it is sent, and nothing of a file someone else attached", async () => {
    expect(await details("uA")).toMatchObject([{ title: "Bids" }]);
    message(OPEN, { user_created: "uB" });
    expect(await details("uB")).toEqual(bare);
    file.description = "record-lease";
    expect(await details("uA")).toEqual(bare);
  });
});

describe("how it is served", () => {
  it.each([
    ["application/pdf", "inline"],
    ["text/plain; charset=utf-8", "inline"],
    ["text/html", "download"],
    ["application/xhtml+xml", "download"],
    [null, "download"],
  ])("%s: %s", async (type, how) => {
    file.type = type;
    comment(DOCUMENT);
    expect(await open("uB")).toBe(how);
  });

  it("downloads a PDF when asked to", async () => {
    comment(DOCUMENT);
    query = { download: "" };
    expect(await open("uB")).toBe("download");
  });

  it("opens nothing when a read fails", async () => {
    comment(DOCUMENT);
    broken = "hoa_comments";
    expect(await openers()).toEqual([]);
  });
});
