/**
 * A meeting's files through the asset proxy (docs/spec-meeting-audience.md):
 * its notice, its recording and its attachments follow the meeting. Whoever
 * works meetings opens them, published or not; a board seat every published
 * meeting's; a member only a published meeting that reaches them. Belonging to the community is no
 * longer enough, unless the same file is also filed where the community's
 * members may read it.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/governing-sources", () => ({ mayOpenGoverningSourceFile: async () => null }));
vi.mock("#core/server/utils/lease-documents", () => ({ mayOpenLeaseDocument: async () => null }));
vi.mock("#core/server/utils/expense-receipts", () => ({ mayOpenExpenseReceipt: async () => null }));
const streamed: Array<{ id: string; opts?: { transforms?: boolean } }> = [];
vi.mock("#core/server/utils/asset-stream", () => ({
  streamDirectusFile: async (_e: unknown, file: { id: string }, opts?: { transforms?: boolean }) => {
    streamed.push({ id: file.id, opts });
    return { streamed: file.id };
  },
}));

const M = { owners: uuid(4001), draft: uuid(4002), all: uuid(4003), theirs: uuid(4004) };
const F = {
  notice: uuid(4101),
  recording: uuid(4102),
  attachment: uuid(4103),
  draftNotice: uuid(4104),
  allNotice: uuid(4105),
  theirs: uuid(4106),
  /** On the owners' meeting and also filed in the community's library. */
  shared: uuid(4107),
  loose: uuid(4108),
  /** Images marked record-meeting: an attachment and a notice of the owners' meeting, and one no meeting names. */
  image: uuid(4109),
  imageNotice: uuid(4110),
  orphanImage: uuid(4111),
  /** An agenda's / minutes' PDF, named only by its paper (pdf_file): on the owners' meeting, on an unpublished one, on an all-audience one, on another community's, and one no paper names. */
  ownersPaperPdf: uuid(4112),
  draftPaperPdf: uuid(4113),
  allPaperPdf: uuid(4114),
  theirsPaperPdf: uuid(4115),
  orphanPaperPdf: uuid(4116),
};
const PAPER_PDFS = new Set([F.ownersPaperPdf, F.draftPaperPdf, F.allPaperPdf, F.theirsPaperPdf, F.orphanPaperPdf]);
const IMAGES = new Set([F.image, F.imageNotice, F.orphanImage]);

type Caller = Who & { org?: string };
const WHO = {
  admin: PERSONAS.admin as Caller,
  manager: { ...PERSONAS.manager, grants: { meetings: true } } as Caller,
  board: { ...PERSONAS.board, residency: "tenant" } as Caller,
  owner: { ...PERSONAS.owner, residency: "owner" } as Caller,
  tenant: { userId: uuid(9), memberId: uuid(19), residency: "tenant" } as Caller,
  theirMember: { userId: uuid(9), memberId: uuid(19), residency: "owner", org: OTHER } as Caller,
  outsider: PERSONAS.outsider as Caller,
};

const pdf = (id: string) =>
  PAPER_PDFS.has(id)
    ? { id, type: "application/pdf", filename_download: "agenda.pdf", description: "record-meeting" }
    : IMAGES.has(id)
    ? { id, type: "image/png", filename_download: "photo.png", description: "record-meeting" }
    : { id, type: "application/pdf", filename_download: "notice.pdf", description: null };
const meeting = (id: string, organization: string, target_audience: string, is_published: boolean, over: Record<string, unknown> = {}) => ({
  id, organization, title: "Meeting", target_audience, is_published, notice_file: null, recording_file: null, ...over,
});

function db(): Db {
  const base = seed();
  return {
    ...base,
    directus_files: [...base.directus_files!, ...Object.values(F).map(pdf)],
    hoa_meetings: [
      meeting(M.owners, ORG, "owners", true, { notice_file: F.notice, recording_file: F.recording }),
      meeting(M.draft, ORG, "all", false, { notice_file: F.draftNotice }),
      meeting(M.all, ORG, "all", true, { notice_file: F.allNotice }),
      meeting(uuid(4005), ORG, "owners", true, { notice_file: F.imageNotice }),
      meeting(M.theirs, OTHER, "all", true, { notice_file: F.theirs }),
    ],
    hoa_meeting_papers: [
      { id: "p1", organization: ORG, meeting: M.owners, kind: "agenda", pdf_file: F.ownersPaperPdf },
      { id: "p2", organization: ORG, meeting: M.draft, kind: "agenda", pdf_file: F.draftPaperPdf },
      { id: "p3", organization: ORG, meeting: M.all, kind: "minutes", pdf_file: F.allPaperPdf },
      { id: "p4", organization: OTHER, meeting: M.theirs, kind: "agenda", pdf_file: F.theirsPaperPdf },
    ],
    hoa_meetings_files: [
      { id: 1, hoa_meetings_id: M.owners, directus_files_id: F.attachment },
      { id: 2, hoa_meetings_id: M.owners, directus_files_id: F.shared },
      { id: 3, hoa_meetings_id: M.owners, directus_files_id: F.image },
    ],
  };
}

const state: { who: Caller; db: Db } = { who: WHO.admin, db: db() };
const inOrg = (orgId: string) => (state.who.org ?? ORG) === orgId;
let asset: (e: any) => Promise<any>;
const open = (id: string, query?: Record<string, string>) => asset(ev({ params: { id }, ...(query ? { query } : {}) }));
const refused = (id: string, label = "") => expect(open(id), label).rejects.toMatchObject({ statusCode: 403 });
const served = (id: string, label = "") => expect(open(id), label).resolves.toEqual({ streamed: id });

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("checkAdminAccess", async (_e: unknown, orgId: string) => ({ isAdmin: !!state.who.admin && inOrg(orgId) }));
  vi.stubGlobal("checkMembership", async (_e: unknown, orgId: string) => ({ isMember: !!state.who.memberId && inOrg(orgId) }));
  const base = (globalThis as any).getRoleContext;
  vi.stubGlobal("getRoleContext", async (e: any, orgId: string) =>
    inOrg(orgId)
      ? base(e, orgId)
      : { context: { membershipId: null, residency: "none", hats: { board: false, admin: false }, areas: { meetings: { canWork: false } } }, allowed: false }
  );
  // The other owners of a file: F.shared is also in the library; the meeting tables are not asked.
  vi.stubGlobal("fileOwnerOrgIds", async (id: string, opts: { except?: string[] } = {}) => {
    expect(opts.except).toEqual(expect.arrayContaining(["hoa_meetings", "hoa_meetings_files"]));
    return new Set(id === F.shared ? [ORG] : []);
  });
  vi.stubGlobal("isDataExportArchive", async () => false);
  asset = (await import("#core/server/api/directus/assets/[id].get")).default as any;
});

beforeEach(() => {
  streamed.length = 0;
  state.db = db();
  state.who = WHO.admin;
});

describe("a meeting's file through the asset proxy", () => {
  it("is served to a member the published meeting reaches: notice, recording and attachment", async () => {
    state.who = WHO.owner;
    for (const id of [F.notice, F.recording, F.attachment, F.allNotice]) await served(id);
  });

  it("is refused to a member the meeting does not reach", async () => {
    state.who = WHO.tenant;
    for (const id of [F.notice, F.recording, F.attachment]) await refused(id);
    await served(F.allNotice);
  });

  it("an unpublished meeting's file is refused to a member it would reach", async () => {
    for (const who of [WHO.owner, WHO.tenant]) {
      state.who = who;
      await refused(F.draftNotice);
    }
  });

  it("whoever works meetings opens every meeting's files, published or not", async () => {
    for (const who of [WHO.admin, WHO.manager]) {
      state.who = who;
      for (const id of [F.notice, F.recording, F.attachment, F.draftNotice, F.allNotice]) await served(id, JSON.stringify(who));
    }
  });

  it("a board seat opens every published meeting's files, whatever the audience, and no draft's", async () => {
    state.who = WHO.board;
    for (const id of [F.notice, F.recording, F.attachment, F.allNotice]) await served(id);
    await refused(F.draftNotice);
  });

  it("another community's meeting file is refused, even to an admin here; its own member opens it", async () => {
    for (const who of [WHO.owner, WHO.admin, WHO.outsider]) {
      state.who = who;
      await refused(F.theirs);
    }
    state.who = WHO.theirMember;
    await served(F.theirs);
  });

  it("a file also filed in the community's library still opens to its members there", async () => {
    state.who = WHO.tenant;
    await served(F.shared);
  });

  it("a pending membership opens no meeting's file, board seat or not; a pending admin still does", async () => {
    for (const who of [{ ...WHO.owner, pending: true }, { ...WHO.board, pending: true }] as Caller[]) {
      state.who = who;
      for (const id of [F.notice, F.recording, F.attachment, F.allNotice, F.draftNotice]) await refused(id);
    }
    state.who = { ...WHO.admin, pending: true } as Caller;
    for (const id of [F.notice, F.allNotice, F.draftNotice]) await served(id);
  });

  it("a file nothing claims is refused, as before", async () => {
    state.who = WHO.admin;
    await refused(F.loose);
  });
});

describe("a meeting's image, marked record-meeting", () => {
  it("is refused to someone outside the community and to a member the meeting does not reach", async () => {
    for (const who of [WHO.outsider, WHO.theirMember, WHO.tenant]) {
      state.who = who;
      for (const id of [F.image, F.imageNotice]) await refused(id, JSON.stringify(who));
    }
  });

  it("is served to a member the meeting reaches and to whoever works meetings", async () => {
    for (const who of [WHO.owner, WHO.board, WHO.admin, WHO.manager]) {
      state.who = who;
      for (const id of [F.image, F.imageNotice]) await served(id, JSON.stringify(who));
    }
  });

  it("an unpublished meeting's image is refused to a member it would reach", async () => {
    state.db.hoa_meetings!.find((m) => m.notice_file === F.imageNotice)!.is_published = false;
    state.who = WHO.owner;
    await refused(F.imageNotice);
    state.who = WHO.admin;
    await served(F.imageNotice);
  });

  it("keeps transforms allowed, so a thumbnail works", async () => {
    state.who = WHO.owner;
    await expect(open(F.image, { width: "320", fit: "cover" })).resolves.toEqual({ streamed: F.image });
    expect(streamed.at(-1)).toEqual({ id: F.image, opts: undefined });
  });

  it("is served to no one when no meeting names it, not even an admin", async () => {
    for (const who of [WHO.admin, WHO.owner]) {
      state.who = who;
      await refused(F.orphanImage);
    }
  });
});

describe("an agenda's or minutes' PDF, named only by its paper (pdf_file)", () => {
  it("is served to the members the meeting reaches and to whoever works meetings, and to a board seat once published", async () => {
    for (const who of [WHO.owner, WHO.board, WHO.admin, WHO.manager]) {
      state.who = who;
      await served(F.ownersPaperPdf, JSON.stringify(who));
    }
    state.who = WHO.tenant;
    await served(F.allPaperPdf);
  });

  it("is refused to a member the meeting does not reach, and to someone outside the community", async () => {
    for (const who of [WHO.tenant, WHO.outsider, WHO.theirMember]) {
      state.who = who;
      await refused(F.ownersPaperPdf, JSON.stringify(who));
    }
    state.who = WHO.outsider;
    await refused(F.allPaperPdf);
  });

  it("follows the publish switch: an unpublished meeting's PDF is the work rule's alone", async () => {
    for (const who of [WHO.owner, WHO.tenant, WHO.board]) {
      state.who = who;
      await refused(F.draftPaperPdf, JSON.stringify(who));
    }
    for (const who of [WHO.admin, WHO.manager]) {
      state.who = who;
      await served(F.draftPaperPdf);
    }
  });

  it("is another community's alone", async () => {
    for (const who of [WHO.owner, WHO.admin]) {
      state.who = who;
      await refused(F.theirsPaperPdf);
    }
    state.who = WHO.theirMember;
    await served(F.theirsPaperPdf);
  });

  it("is served to no one when no paper names it", async () => {
    for (const who of [WHO.admin, WHO.owner]) {
      state.who = who;
      await refused(F.orphanPaperPdf);
    }
  });
});
