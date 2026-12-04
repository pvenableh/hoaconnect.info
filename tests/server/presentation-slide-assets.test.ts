/**
 * A slide image through the asset proxy (docs/spec-meeting-presentations.md,
 * "Slide images are record files"): file → slide → deck → who may work or
 * view it. It is an image, but never served as an ordinary one: not to a
 * non-member, not to a member of another community, and not to a member while
 * the deck is a draft or before its meeting.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ev, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { F, M, ORG, OTHER, S, SLIDE_MARK, WHO, presentationsDb } from "./__fixtures__/presentations-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const asked: string[] = [];
const other = (name: string) => async () => {
  asked.push(name);
  return null;
};
vi.mock("#core/server/utils/governing-sources", () => ({ mayOpenGoverningSourceFile: other("governing") }));
vi.mock("#core/server/utils/lease-documents", () => ({ mayOpenLeaseDocument: other("lease") }));
vi.mock("#core/server/utils/expense-receipts", () => ({ mayOpenExpenseReceipt: other("receipt") }));
vi.mock("#core/server/utils/asset-stream", () => ({
  streamDirectusFile: async (_e: unknown, file: { id: string }, opts?: { transforms?: boolean }) => ({ streamed: file.id, transforms: opts?.transforms !== false }),
}));

/** `org`: the community the persona's seat, admin role, grant or area is in. */
type Caller = Who & { org?: string };
const state: { who: Caller; db: Db } = { who: WHO.admin, db: presentationsDb() };
const inOrg = (orgId: string) => (state.who.org ?? ORG) === orgId;

let asset: (e: any) => Promise<any>;
const open = (id: string) => asset(ev({ params: { id } }));
const refused = (id: string) => expect(open(id)).rejects.toMatchObject({ statusCode: 403 });
const served = (id: string) => expect(open(id)).resolves.toEqual({ streamed: id, transforms: true });

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  // The fixture's hats ignore the community asked about; these do not.
  vi.stubGlobal("checkAdminAccess", async (_e: unknown, orgId: string) => ({ isAdmin: !!state.who.admin && inOrg(orgId) }));
  vi.stubGlobal("checkMembership", async (_e: unknown, orgId: string) => ({ isMember: !!state.who.memberId && inOrg(orgId) }));
  vi.stubGlobal("getManagerGrants", async (_e: unknown, orgId: string) => (inOrg(orgId) ? (state.who.grants ?? null) : null));
  vi.stubGlobal("getHelperAreas", async (_e: unknown, orgId: string) => (inOrg(orgId) ? (state.who.helps ?? []) : []));
  vi.stubGlobal("fileOwnerOrgIds", async () => {
    asked.push("owners");
    return new Set<string>();
  });
  vi.stubGlobal("isDataExportArchive", async () => false);
  asset = (await import("#core/server/api/directus/assets/[id].get")).default as any;
});

beforeEach(() => {
  state.db = presentationsDb();
  state.who = WHO.admin;
  asked.length = 0;
});

describe("a slide image through the asset proxy", () => {
  it("needs a session", async () => {
    state.who = WHO.nobody;
    await expect(open(F.a)).rejects.toMatchObject({ statusCode: 401 });
  });

  it("is refused to a non-member, though it is an image", async () => {
    for (const who of [WHO.outsider, WHO.plainManager]) {
      state.who = who;
      await refused(F.a);
    }
  });

  it("is refused to a member, an admin and a helper of another community", async () => {
    for (const who of [WHO.member, WHO.admin, WHO.helper, WHO.manager]) {
      state.who = { ...who, org: OTHER };
      await refused(F.a);
    }
    // And theirs to ours.
    state.who = WHO.admin;
    await refused(F.theirs);
    state.who = { ...WHO.member, org: OTHER };
    await served(F.theirs);
  });

  it("is refused to a member while the deck is a draft", async () => {
    for (const who of [WHO.member, WHO.board]) {
      state.who = who;
      await refused(F.draft);
    }
  });

  it("is refused to a member before the deck's meeting, and served with the switch on", async () => {
    state.who = WHO.member;
    await refused(F.early);
    await served(F.earlyOn);
  });

  it("is served to a member once the deck is published on a started, published meeting", async () => {
    for (const who of [WHO.member, WHO.board]) {
      state.who = who;
      await served(F.a);
    }
  });

  it("is refused to a member whose deck's meeting does not reach them (docs/spec-meeting-audience.md)", async () => {
    state.db.hoa_meetings!.find((m) => m.id === M.started)!.target_audience = "owners";
    state.who = { ...WHO.member, residency: "tenant" };
    await refused(F.a);
    for (const who of [{ ...WHO.member, residency: "owner" } as Caller, WHO.board, WHO.manager]) {
      state.who = who;
      await served(F.a);
    }
  });

  it("is refused to a pending membership, board seat or not, even with the switch on; a pending admin still opens it", async () => {
    for (const who of [{ ...WHO.member, pending: true }, { ...WHO.board, pending: true }] as Who[]) {
      state.who = who;
      await refused(F.a);
      await refused(F.earlyOn);
    }
    state.who = { ...WHO.admin, pending: true } as Who;
    await served(F.a);
  });

  it("is served to whoever works meetings, draft or not", async () => {
    for (const who of [WHO.admin, WHO.manager, WHO.helper]) {
      state.who = who;
      for (const id of [F.a, F.draft, F.early]) await served(id);
    }
  });

  it("is served to no one until a slide names it", async () => {
    for (const who of [WHO.admin, WHO.helper, WHO.member]) {
      state.who = who;
      await refused(F.unnamed);
    }
    // A deleted slide leaves its file as closed as an unnamed one.
    state.db.hoa_presentation_slides = state.db.hoa_presentation_slides!.filter((s) => s.id !== S.a);
    state.who = WHO.admin;
    await refused(F.a);
  });

  it("is not opened by a slide whose community is not its deck's", async () => {
    state.db.hoa_presentation_slides!.find((s) => s.id === S.a)!.organization = OTHER;
    for (const who of [WHO.admin, { ...WHO.admin, org: OTHER }]) {
      state.who = who;
      await refused(F.a);
    }
  });

  it("asks only the slide's rule: not a lease's, a receipt's or the library's", async () => {
    state.who = WHO.member;
    await served(F.a);
    await refused(F.draft);
    expect(asked).toEqual([]);
  });

  it("a file that only looks like a slide by type still takes the ordinary path", async () => {
    const plain = uuid(2390);
    state.db.directus_files!.push({ id: plain, type: "image/jpeg", description: null, filename_download: "pool.jpg" });
    state.who = WHO.outsider;
    await served(plain);
    expect(SLIDE_MARK).toBe("record-presentation-slide");
  });
});
